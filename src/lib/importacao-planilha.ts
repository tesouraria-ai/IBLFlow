// Importação da planilha de lançamentos (modelo da RA): Contas a Pagar e Receitas.
// Regras:
//  - cada campo é lido SEMPRE pelo nome do cabeçalho; nenhuma leitura por posição;
//  - cabeçalho obrigatório ausente → a importação para (não adivinha);
//  - banco = coluna Banco, casado com o cadastro; sem correspondência → linha com erro (nunca deriva da filial/empresa);
//  - filial = coluna Filial, gravada com o nome do cadastro quando casa sem acento/maiúsculas (senão como veio);
//  - nenhuma deduplicação: cada linha da planilha vira um lançamento (rateios repetidos são gravados).
import { erroFlagResumo } from './fechamento-resumo';
import { lerValorNumero } from './valor-numero';
import { avisoFilialDeOutraEmpresa, empresaDoCadastroApp, empresasDoCadastro, filialDoCadastroApp, filiaisOficiais, MOTIVO_NAO_CADASTRADA } from './cadastro-empresa-filial';
import { MOTIVO_PLANO_NAO_CADASTRADO, nomeOficialDoPlano } from './planos-oficiais';
import type { ContaBancaria, Movimento, PlanoContas } from './types';
import { textoNormalizado, valorDataExcel, type XlsxSheetData } from './xlsx-parser';
import { competenciaDaPlanilha, nomeContaEquivalente } from './importacao';
import { competenciaPadrao, contaDeTodasEmpresas, empresaCanonica, contaPertenceEmpresa, erroSentidoClassificacao, grupoCanonico, mesmaConta, mesmaEmpresa, ordenarContasBancarias, sentidoDoLancamento, sentidoInformado } from './utils';
import { contaPelaRegra, fichaSemCredito, type MotivoSemCredito } from './regras-contas';
import { ehContaFicha, socioIndicado } from './socios';
import { chaveFilial, filiaisDaEmpresa } from './opcoes-edicao';
export { chaveFilial };

export const CAMPOS = {
  vencimento: 'Data De Vencimento',
  classificacao: 'Classificação',
  plano: 'Plano de Contas',
  item: 'Item',
  forma: 'Forma de Pagamento',
  banco: 'Banco',
  competencia: 'Competencia',
  filial: 'Filial',
  valor: 'Valor',
  pagamento: 'Data do Pagamento',
} as const;
export type Campo = keyof typeof CAMPOS;

// Nomes aceitos para cada campo, comparados pela chave do cabeçalho (chaveCabecalho). Cada nome vale só para o seu
// campo: "Pagamento" não é "Forma de Pagamento", porque a comparação é pelo nome inteiro.
const GRAFIAS: Record<Campo, string[]> = {
  vencimento: ['Data De Vencimento', 'Vencimento', 'Venc', 'Dt Vencimento', 'Data Venc'],
  classificacao: ['Classificação', 'Classe'],
  plano: ['Plano de Contas', 'Plano', 'Plano de Conta'],
  item: ['Item', 'Descrição', 'Histórico'], // a coluna da descrição pode vir como "Item", "Descrição" ou "Histórico"
  forma: ['Forma de Pagamento', 'Forma', 'Forma Pgto', 'Meio de Pagamento'],
  banco: ['Banco', 'Conta', 'Conta Bancária'],
  competencia: ['Competencia', 'Competência', 'Comp', 'Mês Competência', 'Mês'],
  filial: ['Filial', 'Loja'],
  valor: ['Valor', 'Valor (R$)', 'Valor Pago', 'Valor Total'],
  pagamento: ['Data do Pagamento', 'Pagamento', 'Data Pgto', 'Dt Pagamento', 'Pago em', 'Data da Baixa', 'Baixa'],
};
/** Campos que a planilha precisa ter. A forma de pagamento é opcional: sem a coluna, fica em branco. */
const OBRIGATORIOS = new Set<Campo>(['vencimento', 'classificacao', 'plano', 'item', 'banco', 'competencia', 'filial', 'valor', 'pagamento']);
// Empresa da linha: coluna "Grupo" (aba DEMAIS) ou "Empresa". Sem a coluna, vale o nome da aba (ex.: aba "RA").
// Linhas "Ficha Sócio": o sócio vem da coluna "Sócio" (se houver), senão do plano de contas ou do item.
// Coluna opcional "Dcto"/"Documento": número do documento, gravado em documentoBanco.documento (como no extrato) e usado
// no "importar só o que falta".
// Coluna opcional "Resumo Fechamento"/"Entra no resumo do fechamento": sim/s/x/1 marca a linha para a guia Resumo saldos.
const OPCIONAIS = { empresa: ['Empresa', 'Grupo'], socio: ['Sócio', 'Socio'], documento: ['Dcto', 'Dcto.', 'Docto', 'Documento'], resumo: ['Resumo Fechamento', 'Resumo do Fechamento', 'Entra no resumo do fechamento', 'Entra no resumo do fechamento?'] };

/** Valor da coluna "Resumo Fechamento" que liga a marcação. */
export const marcaResumoFechamento = (v: unknown) => ['SIM', 'S', 'X', '1', 'TRUE', 'VERDADEIRO'].includes(textoNormalizado(String(v ?? '')));

export type MapaCabecalhos = Record<Campo, string> & { empresa?: string; socio?: string; documento?: string; resumo?: string };

// Palavras de ligação que não mudam o nome da coluna: "Data de Pagamento" = "Data do Pagamento".
const LIGACOES = new Set(['DE', 'DO', 'DA', 'DOS', 'DAS', 'EM']);
/** Chave de comparação de um cabeçalho: sem acento, em maiúsculas, sem pontuação (. : / - _ ( ) R$), sem espaço extra
 *  nem espaço não separável, e sem as palavras de ligação. "Data  de  Vencimento" = "Data de Vencimento" = "DATA VENCIMENTO". */
export function chaveCabecalho(s: unknown): string {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
    .replace(/R\$/g, ' ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .split(' ').filter(p => p && !LIGACOES.has(p)).join(' ');
}

/** Localiza os cabeçalhos da aba pelo nome. Um campo casado por mais de uma coluna é "repetido" (nunca escolhe uma
 *  sozinho). Devolve os ausentes, os repetidos e os cabeçalhos encontrados na aba (para a mensagem de erro). */
export function mapearCabecalhos(cabecalhos: string[]): { mapa: MapaCabecalhos | null; ausentes: string[]; repetidos: string[]; encontrados: string[] } {
  const porChave = new Map<string, string[]>();
  for (const c of cabecalhos) {
    const k = chaveCabecalho(c);
    if (k) porChave.set(k, [...(porChave.get(k) ?? []), c]);
  }
  const achar = (nomes: string[]) => [...new Set(nomes.map(chaveCabecalho))].flatMap(k => porChave.get(k) ?? []);
  const mapa: Partial<MapaCabecalhos> = {};
  const ausentes: string[] = [];
  const repetidos: string[] = [];
  for (const campo of Object.keys(GRAFIAS) as Campo[]) {
    const achados = achar(GRAFIAS[campo]);
    if (achados.length > 1) repetidos.push(CAMPOS[campo]);
    else if (achados.length === 1) mapa[campo] = achados[0];
    else if (OBRIGATORIOS.has(campo)) ausentes.push(CAMPOS[campo]);
  }
  if (mapa.forma === undefined) mapa.forma = ''; // sem a coluna: a leitura dá vazio
  const unico = (nomes: string[]) => { const a = achar(nomes); return a.length === 1 ? a[0] : undefined; };
  const empresa = unico(OPCIONAIS.empresa); if (empresa) mapa.empresa = empresa;
  const socio = unico(OPCIONAIS.socio); if (socio) mapa.socio = socio;
  const documento = unico(OPCIONAIS.documento); if (documento) mapa.documento = documento;
  const resumo = unico(OPCIONAIS.resumo); if (resumo) mapa.resumo = resumo;
  const encontrados = cabecalhos.map(c => String(c ?? '').trim()).filter(Boolean);
  return { mapa: ausentes.length || repetidos.length ? null : (mapa as MapaCabecalhos), ausentes, repetidos, encontrados };
}

/** Converte texto de valor em número sem alterar o valor NEM O SINAL: "1.234,56", "1234,56", "1,234.56", "1234.56", "R$ 145,24", número do Excel.
 *  Devolve null quando não há número. O último separador presente é o decimal. */
export function converterValor(v: unknown): number | null {
  const n = lerValorNumero(v);
  return n === null ? null : Math.round(n * 100) / 100;
}

const numeroConta = (nome?: string) => String(nome ?? '').match(/\d{2,8}-[\dXx]/)?.[0];

export type ComoCasou = 'nome exato' | 'número da conta' | 'nome sem acento' | 'equivalência' | 'regra automática' | 'escolha do operador';
export type CasamentoBanco = { conta: ContaBancaria; como: ComoCasou } | null;

/** Casa o texto da coluna Banco com o cadastro: nome exato; senão o mesmo número de conta (ex.: "SANTA INES / 23280-7"
 *  → "SANTA INÊS / 23280-7"); senão o mesmo nome sem acento/maiúsculas (na empresa, quando houver). Nunca usa a filial. */
export function criarCasadorDeBancos(bancos: ContaBancaria[], aceitarVariacoes = true) {
  // Contas inativas não recebem lançamentos novos (ex.: os "Dinheiro" antigos por empresa).
  const ativos = (bancos ?? []).filter(b => b?.nome && b.ativa !== false);
  // Conta "Todas" (Dinheiro, Ficha Sócio) vale em qualquer empresa.
  const naEmpresaDe = (empresa?: string) => (b: ContaBancaria) => !empresa || contaDeTodasEmpresas(b) || mesmaEmpresa(b.empresaNome, empresa);
  const porNome = new Map(ativos.map(b => [b.nome, b]));
  const porNumero = new Map<string, ContaBancaria[]>();
  for (const b of ativos) { const n = numeroConta(b.nome); if (n) porNumero.set(n, [...(porNumero.get(n) ?? []), b]); }
  const casar = (textoBanco: string, empresa?: string): CasamentoBanco => {
    const exato = porNome.get(textoBanco);
    if (exato) return { conta: exato, como: 'nome exato' };
    if (!aceitarVariacoes) return null;
    const numero = numeroConta(textoBanco);
    const mesmoNumero = numero ? porNumero.get(numero) ?? [] : [];
    if (mesmoNumero.length === 1) return { conta: mesmoNumero[0], como: 'número da conta' };
    // Número sem o dígito (ex.: "IMPERATRIZ / 40983" → "IMPERATRIZ / 40983-9"): só se houver UMA conta com esse
    // número (na empresa da linha, quando conhecida).
    const semDigito = !numero ? String(textoBanco).match(/(?:^|[^\d])(\d{4,8})\s*$/)?.[1] : undefined;
    if (semDigito) {
      const candidatas = ativos.filter(b => numeroConta(b.nome)?.split('-')[0] === semDigito);
      const naEmpresa = candidatas.filter(naEmpresaDe(empresa));
      if (naEmpresa.length === 1) return { conta: naEmpresa[0], como: 'número da conta' };
    }
    const chave = textoNormalizado(textoBanco);
    const mesmoNome = ativos.filter(b => textoNormalizado(b.nome) === chave);
    const daEmpresa = mesmoNome.filter(naEmpresaDe(empresa));
    if (daEmpresa.length === 1) return { conta: daEmpresa[0], como: 'nome sem acento' };
    // Equivalências da lista única (src/lib/importacao.ts), ex.: "CAIXA DINHEIRO" → conta "Dinheiro" da empresa.
    const equivalente = nomeContaEquivalente(textoBanco);
    if (equivalente) {
      const alvo = ativos.filter(b => textoNormalizado(b.nome) === textoNormalizado(equivalente));
      const naEmpresa = alvo.filter(naEmpresaDe(empresa));
      if (naEmpresa.length === 1) return { conta: naEmpresa[0], como: 'equivalência' };
    }
    return null;
  };
  // Conta INATIVA com o mesmo nome/número (só para o aviso: nunca é escolhida).
  const inativas = (bancos ?? []).filter(b => b?.nome && b.ativa === false);
  const inativa = (textoBanco: string, empresa?: string) => {
    const numero = numeroConta(textoBanco);
    const chave = textoNormalizado(textoBanco);
    const mesmas = inativas.filter(b => b.nome === textoBanco || (numero && numeroConta(b.nome) === numero) || textoNormalizado(b.nome) === chave);
    return mesmas.find(naEmpresaDe(empresa)) ?? mesmas[0];
  };
  // As contas ativas ficam junto do casador para as regras automáticas (src/lib/regras-contas.ts).
  return Object.assign(casar, { contas: ativos, todas: (bancos ?? []).filter(b => b?.nome), inativa });
}

export type MotivoDescarte = 'sem data' | 'sem valor' | 'banco não cadastrado' | 'sem banco' | 'sem classificação' | 'valor inválido' | 'pagamento sem conta' | 'plano não cadastrado' | 'sentido contrário';
export const MOTIVO_PAGAMENTO_SEM_CONTA = 'Data de pagamento sem conta bancária';
export type LinhaDescartada = { aba: string; linha: number; motivo: MotivoDescarte; detalhe: string; banco: string; valor: string; data: string; item: string; competencia?: string; pagamento?: string };
export type Pendencia = 'empresa' | 'filial' | 'conta' | 'classificacao' | 'socio';
/** De onde veio a empresa da linha (mostrado na revisão). */
export type OrigemEmpresa = 'grupo' | 'aba' | 'conta' | 'filial' | 'escolhida';
export const ROTULO_ORIGEM_EMPRESA: Record<OrigemEmpresa, string> = { grupo: 'Grupo', aba: 'Aba', conta: 'Conta', filial: 'Filial', escolhida: 'Escolhida' };
export type LinhaConvertida = {
  aba: string; linha: number; tipo: 'receita' | 'despesa'; movimento: Movimento;
  bancoPlanilha: string; casamento: ComoCasou | 'pendente';
  /** Empresa da linha (ver definirEmpresaDaLinha). Vazia = o operador escolhe na revisão (pendência "empresa"). */
  empresaLinha?: string;
  origemEmpresa?: OrigemEmpresa;
  /** Sócio indicado na linha (coluna Sócio, plano ou item); usado quando a conta é "Ficha Sócio". */
  socio?: string;
  /** Conta do cadastro em que a linha caiu na conversão (antes das escolhas). */
  contaId?: number;
  /** Linha que aparece na lista de escolhas mesmo sem pendência: conta "Ficha Sócio" ou conta por regra automática. */
  revisao?: 'ficha' | 'regra';
  /** Linha "Ficha Sócio" que nunca gera crédito na ficha (RETIRADA, REEMBOLSO/CUSTAS, APENAS EXECUÇÃO). */
  semCredito?: MotivoSemCredito;
  /** Informação para o operador que não bloqueia (ex.: "APENAS EXECUÇÃO"). */
  aviso?: string;
  /** Motivo de cada pendência (a tela mostra os das pendências que restam). */
  motivos?: Partial<Record<Pendencia, string>>;
  /** O que o operador ainda precisa escolher antes de importar (nunca descartada em silêncio). */
  pendencias: Pendencia[];
  motivoPendencia?: string;
  classificacaoPlanilha?: string;
  /** Texto da coluna Filial (a filial gravada é sempre a do cadastro; sem correspondência: pendência "filial"). */
  filialPlanilha?: string;
  /** Filial que só existe em outra empresa: aviso para conferir (não bloqueia). */
  avisoFilial?: string;
};

/** Normaliza a classificação. RATEIOS (RECEITAS) vira REPASSES ( C ) com plano Repasse. */
export function classificar(classificacao: string, plano: string): { tipo: 'receita' | 'despesa'; classificacao: string; plano: string } | null {
  const n = textoNormalizado(classificacao);
  if (!n) return null;
  if (n === 'RATEIOS RECEITAS') return { tipo: 'receita', classificacao: 'REPASSES ( C )', plano: 'Repasse' };
  if (n === 'RECEITAS' || n === 'RECEITA') return { tipo: 'receita', classificacao: 'RECEITAS', plano };
  if (n === 'REPASSES C') return { tipo: 'receita', classificacao: 'REPASSES ( C )', plano };
  return { tipo: 'despesa', classificacao: classificacao.trim(), plano };
}

type Contexto = {
  lote: string;
  /** Prefixo estável do id de cada linha (ex.: "PLAN-programacao_set"). Com ele, o id é arquivo + aba + linha da planilha
   *  + hash do conteúdo e não muda entre importações: reimportar o mesmo arquivo não duplica. Sem ele, usa o lote. */
  chave?: string;
  casarBanco: ReturnType<typeof criarCasadorDeBancos>;
  empresaPadrao?: string;
  planos?: PlanoContas[];
  /** Empresas cadastradas (nomes). Sem a lista: as empresas das contas ativas. */
  empresas?: string[];
  /** Quem importa é admin ou aprovador: só então a coluna "Resumo Fechamento" marca a flag (senão é ignorada e contada). */
  podeMarcarResumo?: boolean;
};

const texto = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());

const canon = (e?: string | null) => (e ? grupoCanonico(e) ?? String(e).trim() : '');
/** Filial do cadastro (mesma lista da edição: filiais do grupo da empresa + filiais das contas) com o mesmo nome sem
 *  acento/maiúsculas/espaços extras e sem o prefixo "Filial -" ("AÇAILÂNDIA" → "Filial - Açailândia"). Grava o nome do
 *  cadastro; sem UMA correspondência, fica o texto da planilha (aparece "fora do cadastro" na edição). */
export function filialDoCadastro(filial: string, empresa: string | undefined, bancos: ContaBancaria[]): string {
  const original = texto(filial);
  const k = chaveFilial(original);
  if (!k) return original;
  const iguais = [...new Set(filiaisDaEmpresa(bancos, empresa || 'Todas').filter(f => chaveFilial(f) === k))];
  return iguais.length === 1 ? iguais[0]! : original;
}

/** Filiais que não estão em nenhuma conta cadastrada, com a empresa confirmada pelo usuário (chave = chaveFilial:
 *  sem acento/maiúsculas, pontuação vira espaço, sem o prefixo "Filial -"). A filial das contas cadastradas vem antes deste mapa
 *  ("Paragominas (IBL)" → IBL NET e "Bragança" → M2 já vêm do cadastro). Nunca por aproximação do nome. */
export const FILIAIS_SEM_CONTA: Readonly<Record<string, string>> = { OUREM: 'ML NET', TRACUATEUA: 'ML NET', 'M2 BRAGANCA': 'M2' };

/** Filial da linha pelo cadastro oficial da empresa (src/lib/cadastro-empresa-filial.ts). Vazia fica vazia; sem
 *  empresa ainda, espera a empresa; sem correspondência, pendência (nunca grava o texto da planilha). */
export function filialDaLinha(textoFilial: string, empresa: string | undefined, bancos: ContaBancaria[], cadastradas: string[]): { filial: string; pendente?: string; aviso?: string } {
  const t = texto(textoFilial);
  if (!t || !empresa) return { filial: '' };
  const r = filialDoCadastroApp(t, empresa, bancos, cadastradas);
  if (!r.filial) return { filial: '', pendente: `${MOTIVO_NAO_CADASTRADA}: filial "${t}" em ${empresaCanonica(empresa)}` };
  return { filial: r.filial, ...(r.outraEmpresa ? { aviso: avisoFilialDeOutraEmpresa(r.filial, r.outraEmpresa, empresa) } : {}) };
}

export type DefinicaoEmpresa = { empresa?: string; origem?: OrigemEmpresa; motivo?: string };
/** Empresa do cadastro para o texto da planilha: aceita apelidos (IBL ↔ IBL NET, RA TELECOM ↔ RA, LA TELECOM ↔ LA,
 *  OLIVEIRA ABREU ↔ OLIVEIRA…) e devolve o nome canônico (o usado nos lançamentos e contas). A lista é reduzida aos
 *  nomes canônicos antes de comparar: dois nomes do catálogo do mesmo grupo (ex.: "IBL" e "ER DE ABREU" → IBL NET)
 *  contam como uma empresa só, não como ambiguidade. */
export function empresaDoCadastro(nome: string, empresas: string[]): string | undefined {
  return empresaDoCadastroApp(nome, empresasDoCadastro(empresas));
}
/** Empresa da linha, nesta ordem (nunca chuta):
 *  1) coluna Grupo, se a planilha tiver: valor que seja empresa cadastrada → ela; valor fora da lista → sem empresa
 *     (o operador escolhe). Aba com nome de empresa (aba "RA") → essa empresa.
 *  2) sem Grupo: Banco que casa com conta ativa de uma empresa → a da conta; senão a Filial: contas ativas com a
 *     mesma filial em UMA empresa só → ela; em mais de uma → ambígua. Contas "Todas" não definem empresa.
 *  3) Não deu: sem empresa, com o motivo (a revisão mostra o seletor "Empresa"). */
export function definirEmpresaDaLinha(p: {
  temColunaGrupo: boolean; grupo: string; aba: string; bancoPlanilha: string; filial: string;
  empresas: string[]; contasAtivas: ContaBancaria[]; casar: (texto: string, empresa?: string) => CasamentoBanco;
}): DefinicaoEmpresa {
  const conhecida = (v: string) => empresaDoCadastro(v, p.empresas);
  if (p.temColunaGrupo && p.grupo) {
    const e = conhecida(p.grupo);
    return e ? { empresa: e, origem: 'grupo' } : { motivo: `${MOTIVO_NAO_CADASTRADA}: Grupo "${p.grupo}"` };
  }
  const daAba = conhecida(p.aba);
  if (daAba) return { empresa: daAba, origem: 'aba' };
  const proprias = p.contasAtivas.filter(b => !contaDeTodasEmpresas(b) && b.empresaNome);
  if (p.bancoPlanilha) {
    const c = p.casar(p.bancoPlanilha);
    if (c && !contaDeTodasEmpresas(c.conta) && c.conta.empresaNome) {
      // mesmo nome em mais de uma empresa: a conta não decide
      const mesmas = proprias.filter(b => textoNormalizado(b.nome) === textoNormalizado(c.conta.nome));
      const empresasDaConta = [...new Set(mesmas.map(b => conhecida(b.empresaNome ?? '')).filter(Boolean))];
      const empresa = conhecida(c.conta.empresaNome);
      if (empresa && empresasDaConta.length <= 1) return { empresa, origem: 'conta' };
    }
  }
  const f = chaveFilial(p.filial);
  if (f) {
    const empresasDaFilial = [...new Set(proprias.filter(b => chaveFilial(b.filial) === f).flatMap(b => {
      const empresa = conhecida(b.empresaNome ?? '');
      return empresa ? [empresa] : [];
    }))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    if (empresasDaFilial.length === 1) return { empresa: empresasDaFilial[0], origem: 'filial' };
    const nomeFilial = p.filial.replace(/^\s*filial\s*[-–—:]?\s*/i, '').trim();
    if (empresasDaFilial.length > 1) return { motivo: `Filial ambígua: ${nomeFilial} existe em ${empresasDaFilial.join(', ')}` };
    // Filial sem conta no cadastro: mapa confirmado pelo usuário (FILIAIS_SEM_CONTA); senão o operador escolhe.
    const doMapa = conhecida(FILIAIS_SEM_CONTA[f] ?? '');
    if (doMapa) return { empresa: doMapa, origem: 'filial' };
    return { motivo: `${MOTIVO_NAO_CADASTRADA}: filial ${nomeFilial}` };
  }
  return { motivo: 'Sem Grupo e sem conta correspondente' };
}

/** Converte as linhas de todas as abas. Uma linha da planilha = um lançamento (ou um descarte com motivo). */
export function converterPlanilha(abas: XlsxSheetData[], ctx: Contexto) {
  const convertidas: LinhaConvertida[] = [];
  const descartadas: LinhaDescartada[] = [];
  const errosCabecalho: { aba: string; ausentes: string[]; repetidos: string[]; encontrados: string[] }[] = [];
  // Lista oficial dos planos (nomes já corrigidos). Com ela carregada, plano fora da lista não entra.
  const planoPorNome = new Map((ctx.planos ?? []).map(p => [textoNormalizado(nomeOficialDoPlano(p.nome)), nomeOficialDoPlano(p.nome)]));
  const validarPlano = planoPorNome.size > 0;
  // Cadastro oficial: contas (ativas e inativas) e empresas pelo nome dos lançamentos.
  const contasDoCadastro = ctx.casarBanco.todas ?? ctx.casarBanco.contas ?? [];
  const cadastradas = empresasDoCadastro(ctx.empresas ?? [], contasDoCadastro);
  // Linhas marcadas na coluna "Resumo Fechamento" ignoradas porque quem importa não é admin/aprovador.
  let resumoIgnoradas = 0;
  // Empresa do arquivo: a mais frequente entre as contas que casam sem ajuda (usada para contas com o mesmo nome em
  // várias empresas, como "Dinheiro", quando a planilha não tem coluna Empresa e não foi escolhida uma empresa padrão).
  const contagemEmpresa = new Map<string, number>();
  for (const aba of abas) {
    const { mapa } = mapearCabecalhos(aba.cabecalhos);
    if (!mapa) continue;
    for (const linha of aba.linhas) {
      const c = ctx.casarBanco(texto(linha[mapa.banco]));
      const e = c?.conta.empresaNome && !contaDeTodasEmpresas(c.conta) && (grupoCanonico(c.conta.empresaNome) ?? c.conta.empresaNome);
      if (e) contagemEmpresa.set(e, (contagemEmpresa.get(e) ?? 0) + 1);
    }
  }
  const empresaDoArquivo = [...contagemEmpresa.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  // Ids únicos: id repetido seria ignorado na gravação (upsert ignorando duplicados) — nunca em silêncio.
  const idsUsados = new Set<string>();
  const idsRepetidos: { id: string; aba: string; linha: number }[] = [];
  const prefixo = ctx.chave ?? ctx.lote;
  for (const aba of abas) {
    const { mapa, ausentes, repetidos, encontrados } = mapearCabecalhos(aba.cabecalhos);
    if (!mapa) { errosCabecalho.push({ aba: aba.nome, ausentes, repetidos, encontrados }); continue; }
    for (const linha of aba.linhas) {
      const numeroLinha = Number(linha.__LINHA) || aba.linhas.indexOf(linha) + 2;
      const campo = (c: Campo) => linha[mapa[c]];
      const vencimento = valorDataExcel(campo('vencimento'));
      const dataPagamento = valorDataExcel(campo('pagamento'));
      const bancoPlanilha = texto(campo('banco'));
      const valorBruto = campo('valor');
      const item = texto(campo('item'));
      const base = { aba: aba.nome, linha: numeroLinha, banco: bancoPlanilha, valor: texto(valorBruto), data: vencimento || dataPagamento, item,
        competencia: competenciaDaPlanilha(campo('competencia')) || competenciaPadrao({ dataPagamento, dataVencimento: vencimento }), pagamento: dataPagamento.slice(0, 7) };
      const valor = converterValor(valorBruto);
      if (!vencimento && !dataPagamento) { descartadas.push({ ...base, motivo: 'sem data', detalhe: 'Sem Data De Vencimento e sem Data do Pagamento' }); continue; }
      if (valor === null) { descartadas.push({ ...base, motivo: texto(valorBruto) ? 'valor inválido' : 'sem valor', detalhe: texto(valorBruto) ? `Valor não reconhecido: "${texto(valorBruto)}"` : 'Valor vazio' }); continue; }
      if (valor === 0) { descartadas.push({ ...base, motivo: 'sem valor', detalhe: 'Valor igual a zero' }); continue; }
      // Sem classificação ou sem conta: a linha NÃO é descartada; fica pendente até o operador escolher.
      const classificacaoPlanilha = texto(campo('classificacao'));
      const cls = classificar(classificacaoPlanilha, texto(campo('plano')));
      // Plano de contas: aceita sem diferença de maiúsculas/acentos (e grafias corrigidas) e grava o nome oficial; fora da
      // lista oficial a linha não entra.
      // Classificação com sentido contrário à coluna de fluxo da linha (ENTRADA/SAÍDA na Forma de Pagamento): não entra.
      const erroSentido = cls ? erroSentidoClassificacao(cls.classificacao, sentidoInformado({ formaPagamento: texto(campo('forma')) })) : null;
      if (erroSentido) { descartadas.push({ ...base, motivo: 'sentido contrário', detalhe: erroSentido }); continue; }
      const planoInformado = cls ? cls.plano : texto(campo('plano'));
      if (validarPlano && planoInformado && !planoPorNome.has(textoNormalizado(nomeOficialDoPlano(planoInformado)))) {
        descartadas.push({ ...base, motivo: 'plano não cadastrado', detalhe: `${MOTIVO_PLANO_NAO_CADASTRADO}: "${planoInformado}"` }); continue;
      }
      const colunaEmpresa = mapa.empresa ? texto(linha[mapa.empresa]) : '';
      // Grupo/Empresa "Ficha Sócio": a conta é a Ficha Sócio e a empresa de origem vem da aba, do Banco ou da Filial.
      const fichaNaColunaEmpresa = ehContaFicha(colunaEmpresa);
      const definicao = definirEmpresaDaLinha({
        temColunaGrupo: !!mapa.empresa && !fichaNaColunaEmpresa, grupo: fichaNaColunaEmpresa ? '' : colunaEmpresa, aba: aba.nome,
        bancoPlanilha: fichaNaColunaEmpresa ? '' : bancoPlanilha, filial: texto(campo('filial')), empresas: cadastradas,
        contasAtivas: ctx.casarBanco.contas ?? [], casar: ctx.casarBanco,
      });
      // Empresa padrão escolhida na tela vale como escolha do operador, só onde a planilha não decidiu.
      const padrao = !definicao.empresa && ctx.empresaPadrao ? empresaDoCadastro(ctx.empresaPadrao, cadastradas) : '';
      // Empresa sempre pelo nome usado nos lançamentos (RA, IBL NET…), nunca o do cadastro (RA TELECOM, IBL…).
      const empresaLinha = (definicao.empresa ?? (padrao || undefined)) ? empresaCanonica(definicao.empresa ?? padrao) : undefined;
      const origemEmpresa: OrigemEmpresa | undefined = definicao.empresa ? definicao.origem : padrao ? 'escolhida' : undefined;
      // Regras automáticas (PagSeguro → PagBank, MODOBANK IBL, MERCADO PAGO → Vendas Online) vêm antes do casamento por nome.
      const regra = !fichaNaColunaEmpresa && bancoPlanilha ? contaPelaRegra(bancoPlanilha, empresaLinha, ctx.casarBanco.contas ?? []) : undefined;
      const casamento: CasamentoBanco = regra
        ? (regra.conta ? { conta: regra.conta, como: 'regra automática' } : null)
        : fichaNaColunaEmpresa ? ctx.casarBanco('Ficha Sócio', empresaLinha) : bancoPlanilha ? ctx.casarBanco(bancoPlanilha, empresaLinha) : null;
      // A conta tem de ser da empresa da linha (ou "Todas"). Conta de outra empresa não vale: a linha pede a conta.
      const regraDeContaFixa = !!regra?.conta && !regra.regra.daEmpresaDaLinha; // ex.: MODOBANK IBL → conta definida na regra
      const contaDeOutraEmpresa = !!casamento && !regraDeContaFixa && !contaDeTodasEmpresas(casamento.conta) && !(empresaLinha && mesmaEmpresa(casamento.conta.empresaNome, empresaLinha));
      const socio = socioIndicado([mapa.socio ? texto(linha[mapa.socio]) : '', texto(campo('plano')), texto(campo('item'))]);
      // Despesa sem conta (coluna Banco vazia): sem data de pagamento entra sem conta; com data de pagamento não entra.
      const despesaSemBanco = (cls?.tipo ?? 'despesa') !== 'receita' && !bancoPlanilha && !fichaNaColunaEmpresa && !regra;
      if (despesaSemBanco && dataPagamento) { descartadas.push({ ...base, motivo: 'pagamento sem conta', detalhe: MOTIVO_PAGAMENTO_SEM_CONTA }); continue; }
      const pendencias: Pendencia[] = [];
      const motivos: string[] = [];
      const motivoPor: Partial<Record<Pendencia, string>> = {};
      if (!empresaLinha) { pendencias.push('empresa'); motivoPor.empresa = definicao.motivo ?? 'Sem Grupo e sem conta correspondente'; }
      if (!cls) { pendencias.push('classificacao'); motivoPor.classificacao = 'Classificação vazia'; }
      if (contaDeOutraEmpresa && empresaLinha) {
        pendencias.push('conta');
        motivoPor.conta = `"${bancoPlanilha}" é conta da empresa ${canon(casamento!.conta.empresaNome)}, não de ${empresaLinha}: escolha a conta`;
      } else if (!casamento && empresaLinha && !despesaSemBanco) {
        pendencias.push('conta');
        motivoPor.conta = regra && !regra.conta
          ? `Regra "${regra.regra.banco}" → ${regra.falta}`
          : !bancoPlanilha ? ['Coluna Banco vazia', empresaLinha, texto(campo('filial'))].filter(Boolean).join(' · ')
          : (() => {
            const inativa = ctx.casarBanco.inativa?.(bancoPlanilha, empresaLinha);
            return inativa
              ? `"${bancoPlanilha}": a conta "${inativa.nome}"${inativa.empresaNome ? ` (${inativa.empresaNome})` : ''} está inativa e não recebe lançamentos novos; não há conta ativa correspondente — escolha uma conta ativa`
              : `"${bancoPlanilha}" não casa com nenhuma conta cadastrada${empresaLinha ? ` da empresa ${empresaLinha}` : ''}`;
          })();
      }
      const casamentoValido = contaDeOutraEmpresa ? null : casamento;
      const contaFicha = !!casamentoValido && ehContaFicha(casamentoValido.conta);
      // Ficha Sócio sem crédito (src/lib/regras-contas.ts): APENAS EXECUÇÃO e REEMBOLSO/CUSTAS ficam sem conta (o operador
      // escolhe); RETIRADA fica na Ficha Sócio como despesa da empresa e só precisa do sócio.
      const regraSemCredito = contaFicha ? fichaSemCredito(item, texto(campo('plano'))) : undefined;
      // "APENAS EXECUÇÃO" é só aviso (decisão do usuário, 04/11/2026): a linha segue como Ficha Sócio e credita o sócio escolhido.
      const avisoExecucao = regraSemCredito?.motivo === 'execucao' ? regraSemCredito.aviso : undefined;
      const semCredito = avisoExecucao ? undefined : regraSemCredito?.motivo;
      const tiraConta = semCredito === 'reembolso';
      const contaDaLinha = tiraConta ? null : casamentoValido;
      if (tiraConta) { pendencias.push('conta'); motivoPor.conta = regraSemCredito!.aviso; }
      const ehFicha = contaFicha && !tiraConta;
      if (ehFicha && !socio) { pendencias.push('socio'); motivoPor.socio = semCredito === 'retirada' ? regraSemCredito!.aviso : avisoExecucao ?? MOTIVO_SEM_SOCIO; }
      // Filial: sempre a do cadastro oficial da empresa; sem correspondência, a linha espera a escolha.
      const filialPlanilha = texto(campo('filial'));
      const fl = filialDaLinha(filialPlanilha, empresaLinha, contasDoCadastro, cadastradas);
      if (fl.pendente) { pendencias.splice(empresaLinha ? 0 : 1, 0, 'filial'); motivoPor.filial = fl.pendente; }
      for (const p of pendencias) motivos.push(motivoPor[p]!);
      // Empresa: coluna Empresa; senão a empresa da conta cadastrada; senão a empresa padrão/do arquivo.
      // Conta "Todas" (Dinheiro, Ficha Sócio): a empresa é a da linha (empresa de origem), nunca "Todas".
      const empresa = empresaLinha;
      const plano = planoPorNome.get(textoNormalizado(nomeOficialDoPlano(planoInformado))) ?? nomeOficialDoPlano(planoInformado);
      const dataLancamento = vencimento || dataPagamento;
      // id = arquivo + aba + linha + hash do conteúdo (conta da planilha + data + valor + descrição): outro arquivo com o
      // mesmo nome e outra linha nessa posição gera outro id (não é tomado por "já importada").
      // (o sufixo "-n" de abas que viram o mesmo nome vem antes do hash, como nos ids antigos)
      let idBase = `${prefixo}-${idDaAba(aba.nome)}-L${numeroLinha}`;
      if (idsUsados.has(idBase)) { idsRepetidos.push({ id: idBase, aba: aba.nome, linha: numeroLinha }); let n = 2; while (idsUsados.has(`${idBase}-${n}`)) n++; idBase = `${idBase}-${n}`; }
      idsUsados.add(idBase);
      const id = `${idBase}-${hashConteudoLinha({ banco: bancoPlanilha, data: dataPagamento || vencimento, valor, item })}`;
      // "Entra no resumo do fechamento?": linha que já soma nas receitas/despesas não recebe a marcação (seria contada
      // duas vezes); fica o aviso para o operador.
      const marcadaNaPlanilha = !!mapa.resumo && marcaResumoFechamento(linha[mapa.resumo]);
      if (marcadaNaPlanilha && !ctx.podeMarcarResumo) resumoIgnoradas++;
      const pedeResumo = marcadaNaPlanilha && !!ctx.podeMarcarResumo;
      const erroResumo = pedeResumo ? erroFlagResumo({ classificacao: cls?.classificacao ?? '', planoContas: plano, item, empresaNome: empresa, valor }, true) : null;
      const avisoLinha = [avisoExecucao, erroResumo].filter(Boolean).join(' ') || undefined;
      convertidas.push({
        aba: aba.nome, linha: numeroLinha, tipo: cls?.tipo ?? 'despesa', bancoPlanilha, casamento: contaDaLinha?.como ?? 'pendente', empresaLinha, origemEmpresa, socio: ehFicha ? socio : undefined,
        contaId: contaDaLinha?.conta.id, revisao: contaFicha ? 'ficha' : regra ? 'regra' : undefined, motivos: motivoPor, semCredito, ...(avisoLinha ? { aviso: avisoLinha } : {}),
        pendencias, motivoPendencia: motivos.join('; ') || undefined, classificacaoPlanilha, filialPlanilha, ...(fl.aviso ? { avisoFilial: fl.aviso } : {}),
        movimento: {
          id,
          dataLancamento,
          dataVencimento: vencimento || dataPagamento,
          dataPagamento,
          classificacao: cls?.classificacao ?? '',
          planoContas: plano,
          item,
          formaPagamento: texto(campo('forma')),
          banco: contaDaLinha?.conta.nome ?? '',
          centroCusto: '',
          competencia: competenciaDaPlanilha(campo('competencia')) || competenciaPadrao({ dataPagamento, dataVencimento: vencimento }),
          filial: fl.filial,
          valor, // com o sinal da planilha (ex.: -0,01 de ajuste de rateio); nunca valor absoluto
          origem: 'manual',
          empresaNome: empresa,
          status: 'pendente',
          lote: ctx.lote,
          ...(mapa.documento && texto(linha[mapa.documento]) ? { documentoBanco: { documento: texto(linha[mapa.documento]) } } : {}),
          ...(pedeResumo && !erroResumo ? { entraResumoFechamento: true } : {}),
        },
      });
    }
  }
  return { convertidas, descartadas, errosCabecalho, empresaDoArquivo, idsRepetidos, resumoIgnoradas };
}

/** Hash curto (6 caracteres, base 36; FNV-1a 32 bits) do conteúdo da linha: conta + data + valor ao centavo + descrição
 *  normalizada. Determinístico: a mesma linha gera o mesmo hash em qualquer importação. */
export function hashConteudoLinha(p: { banco?: string; data?: string; valor: number; item?: string }): string {
  const s = [normItem(p.banco), String(p.data ?? '').slice(0, 10), Math.round((Number(p.valor) || 0) * 100), normItem(p.item)].join('|');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36).padStart(7, '0').slice(-6);
}

/** Id do formato antigo (sem o hash): arquivo + aba + linha [+ "-n" de repetido]. Ids já gravados não mudam. */
export const idSemHash = (id: string) => id.replace(/(-L\d+(?:-\d+)?)-[0-9a-z]{6}$/, '$1');

/** Parte do id que identifica a aba (sem acentos, sem espaços). */
const idDaAba = (nome: string) => nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '_');

/** Prefixo estável do id a partir do nome do arquivo (ex.: "programacao_set.xlsx" → "PLAN-programacao_set"). */
export function chaveDoArquivo(nomeArquivo: string): string {
  const base = nomeArquivo.replace(/\.[^.]+$/, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '');
  return `PLAN-${base || 'planilha'}`;
}

// ---------- O que entra e o que não entra (nada em silêncio) ----------

export type MotivoForaDaImportacao = 'descartada' | 'pendente' | 'fora do escopo' | 'já importada';
export type LinhaQueNaoEntra = { aba: string; linha: number; motivo: MotivoForaDaImportacao; detalhe: string; banco: string; valor: number; competencia: string; pagamento: string; item: string };

/** Todas as linhas da planilha que NÃO serão gravadas nesta importação, cada uma com o motivo. */
export function linhasQueNaoEntram(p: {
  descartadas: LinhaDescartada[]; resolvidas: LinhaConvertida[]; selecionadas: LinhaConvertida[]; jaImportadas?: Set<string> | Map<string, JaImportada>; escopo?: string;
}): LinhaQueNaoEntra[] {
  const sel = new Set(p.selecionadas.map(l => l.movimento.id));
  const out: LinhaQueNaoEntra[] = p.descartadas.map(d => ({
    aba: d.aba, linha: d.linha, motivo: 'descartada' as const, detalhe: `${d.motivo}: ${d.detalhe}`, banco: d.banco,
    valor: converterValor(d.valor) ?? 0, competencia: d.competencia ?? '', pagamento: d.pagamento ?? '', item: d.item,
  }));
  for (const l of p.resolvidas) {
    const m = l.movimento;
    const base = { aba: l.aba, linha: l.linha, banco: l.bancoPlanilha || m.banco, valor: m.valor, competencia: m.competencia ?? '', pagamento: (m.dataPagamento ?? '').slice(0, 7), item: m.item };
    if (!sel.has(m.id)) out.push({ ...base, motivo: 'fora do escopo', detalhe: `${l.tipo === 'receita' ? 'Receita' : 'Despesa'} fora do escopo escolhido${p.escopo ? ` (${p.escopo})` : ''}` });
    else if (l.pendencias.length) out.push({ ...base, motivo: 'pendente', detalhe: l.motivoPendencia ?? 'Aguardando escolha' });
    else if (p.jaImportadas?.has(m.id)) {
      const ja = p.jaImportadas instanceof Map ? p.jaImportadas.get(m.id) : undefined;
      out.push({ ...base, motivo: 'já importada', detalhe: ja ? detalheJaImportada(ja) : 'Esta linha da planilha já está no banco (mesmo arquivo, aba e linha); não é gravada de novo' });
    }
  }
  return out.sort((a, b) => a.aba.localeCompare(b.aba) || a.linha - b.linha);
}

export type ResumoCompetenciaPagamento = { competencia: string; pagamento: string; lidas: number; importar: number; naoEntram: number; valorLido: number; valorImportar: number; motivos: Record<string, number> };

/** Contagem por competência × mês de pagamento: linhas lidas, que serão importadas e que não entram (por motivo).
 *  lidas = importar + naoEntram, sempre. */
export function resumoPorCompetenciaPagamento(importar: LinhaConvertida[], naoEntram: LinhaQueNaoEntra[]): ResumoCompetenciaPagamento[] {
  const m = new Map<string, ResumoCompetenciaPagamento>();
  const pegar = (competencia: string, pagamento: string) => {
    const k = `${competencia}|${pagamento}`;
    if (!m.has(k)) m.set(k, { competencia, pagamento, lidas: 0, importar: 0, naoEntram: 0, valorLido: 0, valorImportar: 0, motivos: {} });
    return m.get(k)!;
  };
  for (const l of importar) {
    const r = pegar(l.movimento.competencia ?? '', (l.movimento.dataPagamento ?? '').slice(0, 7));
    r.lidas++; r.importar++; r.valorLido = cent(r.valorLido + l.movimento.valor); r.valorImportar = cent(r.valorImportar + l.movimento.valor);
  }
  for (const l of naoEntram) {
    const r = pegar(l.competencia, l.pagamento);
    r.lidas++; r.naoEntram++; r.valorLido = cent(r.valorLido + l.valor); r.motivos[l.motivo] = (r.motivos[l.motivo] ?? 0) + 1;
  }
  return [...m.values()].sort((a, b) => a.competencia.localeCompare(b.competencia) || a.pagamento.localeCompare(b.pagamento));
}

/** Totais por conta e competência (receitas e despesas) das linhas que serão importadas. */
export function totaisPorContaCompetencia(linhas: LinhaConvertida[]) {
  const m = new Map<string, { banco: string; empresa: string; competencia: string; receitas: number; despesas: number; qtd: number }>();
  for (const l of linhas) {
    const k = `${l.movimento.banco}|${l.movimento.empresaNome ?? ''}|${l.movimento.competencia ?? ''}`;
    const r = m.get(k) ?? { banco: l.movimento.banco, empresa: l.movimento.empresaNome ?? '', competencia: l.movimento.competencia ?? '', receitas: 0, despesas: 0, qtd: 0 };
    if (l.tipo === 'receita') r.receitas = cent(r.receitas + l.movimento.valor); else r.despesas = cent(r.despesas + l.movimento.valor);
    r.qtd++; m.set(k, r);
  }
  return [...m.values()].sort((a, b) => a.banco.localeCompare(b.banco, 'pt-BR') || a.competencia.localeCompare(b.competencia));
}

// ---------- Escolhas do operador (só durante a importação; nada é gravado como regra permanente) ----------

/** Escolhas do operador na revisão. `plano` vem junto com a classificação (campo Classificação · Plano); sem ele, vale o
 *  plano da planilha. */
export type EscolhaLinha = { empresa?: string; filial?: string; contaId?: number; classificacao?: string; plano?: string; socio?: string };

/** Opção do seletor de sócio: a linha "Ficha Sócio" não é de sócio e vira despesa normal na conta escolhida. */
export const NAO_EH_FICHA = 'Não é ficha de sócio';
const MOTIVO_SEM_SOCIO = 'Ficha Sócio: escolha o sócio ou "Não é ficha de sócio"';
const MOTIVO_NAO_EH_FICHA = 'Não é ficha de sócio: escolha a conta destino';

/** Aplica as escolhas: por linha (id do lançamento) e "aplicar a todas" por texto da coluna Banco (normalizado).
 *  Vale para linhas pendentes e para as linhas em revisão ("Ficha Sócio" e regra automática), que podem ter a conta trocada.
 *  - Sócio escolhido: a conta continua "Ficha Sócio" e a linha gera crédito na ficha.
 *  - "Não é ficha de sócio": despesa normal na conta escolhida (sem crédito); sem conta escolhida, fica pendente. */
/** Chave do "Aplicar a todas as linhas com …": empresa da linha + texto do Banco. A escolha nunca passa para linhas
 *  de outra empresa (mesmo texto, inclusive vazio). */
export function chaveContaPorTexto(l: Pick<LinhaConvertida, 'empresaLinha' | 'bancoPlanilha'>): string {
  const empresa = l.empresaLinha ? grupoCanonico(l.empresaLinha) ?? l.empresaLinha : '';
  return `${textoNormalizado(empresa)}|${textoNormalizado(l.bancoPlanilha)}`;
}

/** Contas oferecidas na escolha de uma linha: as ativas da empresa da linha, mais as contas "Todas" (Dinheiro,
 *  PagSeguro, Ficha Sócio…). Nunca as de outras empresas. Sem empresa definida: só as "Todas".
 *  `semContaDaEmpresa`: a empresa não tem nenhuma conta própria cadastrada (só as "Todas"). */
export function contasParaLinha(bancos: ContaBancaria[], empresa?: string): { contas: ContaBancaria[]; semContaDaEmpresa: boolean } {
  const ativas = (bancos ?? []).filter(b => b && b.ativa !== false);
  // Sem empresa definida: só as contas "Todas" (as das empresas aparecem depois de escolher a empresa).
  if (!empresa) return { contas: ordenarContasBancarias(ativas.filter(b => contaDeTodasEmpresas(b))), semContaDaEmpresa: false };
  const todas = ativas.filter(b => contaDeTodasEmpresas(b));
  const daEmpresa = ativas.filter(b => !contaDeTodasEmpresas(b) && contaPertenceEmpresa(b, empresa));
  return { contas: ordenarContasBancarias([...daEmpresa, ...todas]), semContaDaEmpresa: daEmpresa.length === 0 };
}

/** Texto da opção: nome da conta e a filial (ex.: "DOM ELISEU / 29270-2 · Filial - VE"); conta "Todas" diz isso. */
export function rotuloContaEscolha(b: Pick<ContaBancaria, 'nome' | 'empresaNome'> & { filial?: string }): string {
  const onde = contaDeTodasEmpresas(b) ? 'Todas as empresas' : String(b.filial ?? '').trim() || String(b.empresaNome ?? '').trim();
  return onde ? `${b.nome} · ${onde}` : b.nome;
}

export function aplicarEscolhas(convertidas: LinhaConvertida[], bancos: ContaBancaria[], escolhasPorLinha: Record<string, EscolhaLinha>, contaPorTexto: Record<string, number>, empresas?: string[]): LinhaConvertida[] {
  const cadastradas = empresasDoCadastro(empresas ?? [], bancos);
  const porId = new Map((bancos ?? []).map(b => [b.id, b]));
  const casador = criarCasadorDeBancos(bancos ?? []);
  return convertidas.map(l => {
    if (!l.pendencias.length && !l.revisao) return l;
    const escolha = escolhasPorLinha[l.movimento.id] ?? {};
    // Empresa: a da planilha; sem ela, a escolhida na revisão. Sem empresa, a linha não segue para a conta.
    const pedeEmpresa = l.pendencias.includes('empresa');
    const empresaEscolhida = pedeEmpresa && escolha.empresa ? empresaCanonica(escolha.empresa) : undefined;
    const empresa = l.empresaLinha || empresaEscolhida;
    const origemEmpresa: OrigemEmpresa | undefined = l.empresaLinha ? l.origemEmpresa : empresaEscolhida ? 'escolhida' : undefined;
    const lEf = { ...l, empresaLinha: empresa };
    const daEmpresa = (c?: ContaBancaria) => !!c && (contaDeTodasEmpresas(c) || (!!empresa && mesmaEmpresa(c.empresaNome, empresa)));
    const contaOriginal = l.contaId !== undefined ? porId.get(l.contaId) : undefined;
    // Linha que esperava a empresa: com a empresa escolhida, passa a pedir a conta (a da conversão só vale se for "Todas").
    // Despesa sem conta (Banco vazio) e sem data de pagamento: a conta é opcional (pode ser escolhida, mas não pende).
    const contaOpcional = l.tipo !== 'receita' && !l.bancoPlanilha && !l.movimento.dataPagamento && l.revisao !== 'ficha';
    const precisaConta = !contaOpcional && (l.pendencias.includes('conta') || (pedeEmpresa && !!empresa && !(contaOriginal && contaDeTodasEmpresas(contaOriginal))));
    const automatica = pedeEmpresa && empresa && precisaConta && l.bancoPlanilha ? casador(l.bancoPlanilha, empresa)?.conta : undefined;
    const contaId = escolha.contaId ?? (precisaConta || l.revisao ? contaPorTexto[chaveContaPorTexto(lEf)] : undefined) ?? (daEmpresa(automatica) ? automatica!.id : undefined);
    let conta = contaId !== undefined && contaId !== l.contaId ? porId.get(contaId) : undefined;
    if (conta && !daEmpresa(conta)) conta = undefined; // conta de outra empresa nunca vale ("Todas" vale sem empresa)
    const naoEhFicha = escolha.socio === NAO_EH_FICHA;
    // Linha da Ficha Sócio que estava sem crédito (reembolso/custas) e o operador escolheu um sócio: volta a ser ficha.
    const socioEscolhido = !!escolha.socio && !naoEhFicha;
    const reabreFicha = socioEscolhido && l.semCredito === 'reembolso' && !conta;
    if (reabreFicha) conta = (bancos ?? []).find(b => b.ativa !== false && ehContaFicha(b));
    if (naoEhFicha && conta && ehContaFicha(conta)) conta = undefined;
    // Conta final: a escolhida; senão a da conversão (a Ficha Sócio deixa de valer com "Não é ficha de sócio").
    const bancoOriginal = l.movimento.banco;
    const semConta = !!empresa && !conta && (precisaConta || (naoEhFicha && ehContaFicha(bancoOriginal)));
    const banco = conta ? conta.nome : semConta || !empresa ? (contaOriginal && contaDeTodasEmpresas(contaOriginal) ? bancoOriginal : '') : bancoOriginal;
    const ehFicha = conta ? ehContaFicha(conta) : !semConta && ehContaFicha(banco);
    // Sócio: só nas linhas de ficha que podem ter crédito, ou de RETIRADA (para saber de quem é a retirada).
    const semCreditoFinal = reabreFicha ? undefined : l.semCredito;
    const pedeSocio = ehFicha && !naoEhFicha && (!semCreditoFinal || semCreditoFinal === 'retirada');
    const socio = pedeSocio ? (escolha.socio || l.socio) : undefined;
    const clsEscolhida = l.pendencias.includes('classificacao') && escolha.classificacao ? classificar(escolha.classificacao, escolha.plano ?? l.movimento.planoContas) : null;
    // Classificação escolhida com sentido contrário à linha (ENTRADA/SAÍDA): não vale; a linha continua pedindo a classificação.
    const erroSentidoEscolha = clsEscolhida ? erroSentidoClassificacao(clsEscolhida.classificacao, sentidoInformado(l.movimento)) : null;
    const cls = erroSentidoEscolha ? null : clsEscolhida;

    const motivoConta = l.motivos?.conta
      ?? (l.bancoPlanilha ? `"${l.bancoPlanilha}" não casa com nenhuma conta da empresa ${empresa}` : ['Coluna Banco vazia', empresa, l.movimento.filial].filter(Boolean).join(' · '));
    const pendencias: Pendencia[] = [];
    const motivos: string[] = [];
    if (!empresa) { pendencias.push('empresa'); motivos.push(l.motivos?.empresa ?? 'Escolha a empresa'); }
    // Filial: a escolhida (só da lista oficial da empresa) ou a da planilha casada com o cadastro.
    const filialEscolhida = escolha.filial && empresa && filiaisOficiais(bancos, empresa).includes(escolha.filial) ? escolha.filial : undefined;
    const fl = filialEscolhida ? { filial: filialEscolhida } as ReturnType<typeof filialDaLinha>
      : l.filialPlanilha !== undefined ? filialDaLinha(l.filialPlanilha, empresa, bancos, cadastradas) : { filial: String(l.movimento.filial ?? '') };
    if (fl.pendente) { pendencias.push('filial'); motivos.push(fl.pendente); }
    if (l.pendencias.includes('classificacao') && !cls) { pendencias.push('classificacao'); motivos.push(erroSentidoEscolha ?? l.motivos?.classificacao ?? 'Classificação vazia'); }
    if (semConta) { pendencias.push('conta'); motivos.push(naoEhFicha && ehContaFicha(bancoOriginal) ? MOTIVO_NAO_EH_FICHA : motivoConta); }
    if (pedeSocio && !socio) { pendencias.push('socio'); motivos.push(l.motivos?.socio ?? MOTIVO_SEM_SOCIO); }
    return {
      ...l,
      empresaLinha: empresa,
      origemEmpresa,
      socio,
      semCredito: semCreditoFinal,
      pendencias,
      avisoFilial: fl.aviso,
      motivoPendencia: motivos.join('; ') || undefined,
      tipo: cls?.tipo ?? l.tipo,
      casamento: conta ? (contaId === escolha.contaId || contaPorTexto[chaveContaPorTexto(lEf)] === contaId ? 'escolha do operador' : (automatica ? 'nome sem acento' : 'escolha do operador')) : semConta ? 'pendente' : l.casamento,
      movimento: {
        ...l.movimento,
        banco,
        empresaNome: empresa ?? l.movimento.empresaNome,
        filial: fl.filial,
        ...(cls ? { classificacao: cls.classificacao, planoContas: cls.plano } : {}),
      },
    };
  });
}

export type ResumoBanco = { bancoPlanilha: string; conta?: string; como: ComoCasou | 'pendente'; quantidade: number; valor: number };

/** Cada texto da coluna Banco, a conta do cadastro correspondente (ou pendente) e a quantidade de linhas. */
export function resumoDeBancos(linhas: LinhaConvertida[]): ResumoBanco[] {
  const m = new Map<string, ResumoBanco>();
  for (const l of linhas) {
    const pendente = l.pendencias.includes('conta');
    const chave = `${l.bancoPlanilha}|${pendente ? '' : l.movimento.banco}`;
    const r = m.get(chave) ?? { bancoPlanilha: l.bancoPlanilha, conta: pendente ? undefined : l.movimento.banco, como: pendente ? 'pendente' : l.casamento, quantidade: 0, valor: 0 };
    r.quantidade++; r.valor = Math.round((r.valor + l.movimento.valor) * 100) / 100;
    m.set(chave, r);
  }
  return [...m.values()].sort((a, b) => (a.como === 'pendente' ? -1 : 0) - (b.como === 'pendente' ? -1 : 0) || a.bancoPlanilha.localeCompare(b.bancoPlanilha, 'pt-BR', { sensitivity: 'base' }));
}

// ---------- Conferência por banco e mês ----------

export type GrupoConferencia = { banco: string; competencia: string; qtdPlanilha: number; somaPlanilha: number; qtdGravada: number; somaGravada: number; difQtd: number; difSoma: number };

const cent = (v: number) => Math.round(v * 100) / 100;

/** Agrupa por banco (nome do cadastro) e competência, planilha x gravado. */
export function conferirPorBancoMes(planilha: { banco: string; competencia?: string; valor: number }[], gravado: { banco: string; competencia?: string; valor: number }[]): GrupoConferencia[] {
  const grupos = new Map<string, GrupoConferencia>();
  const pegar = (banco: string, competencia: string) => {
    const k = `${banco}|${competencia}`;
    if (!grupos.has(k)) grupos.set(k, { banco, competencia, qtdPlanilha: 0, somaPlanilha: 0, qtdGravada: 0, somaGravada: 0, difQtd: 0, difSoma: 0 });
    return grupos.get(k)!;
  };
  for (const m of planilha) { const g = pegar(m.banco, m.competencia ?? ''); g.qtdPlanilha++; g.somaPlanilha += m.valor; }
  for (const m of gravado) { const g = pegar(m.banco, m.competencia ?? ''); g.qtdGravada++; g.somaGravada += m.valor; }
  return [...grupos.values()].map(g => ({
    ...g, somaPlanilha: cent(g.somaPlanilha), somaGravada: cent(g.somaGravada),
    difQtd: g.qtdGravada - g.qtdPlanilha, difSoma: cent(g.somaGravada - g.somaPlanilha),
  })).sort((a, b) => a.banco.localeCompare(b.banco, 'pt-BR') || a.competencia.localeCompare(b.competencia));
}

const celulaCsv = (v: unknown) => `"${String(v ?? '').replace(/[\r\n]+/g, ' ').replace(/"/g, '""')}"`;

export function csvDescartadas(linhas: LinhaDescartada[]): string {
  const cab = ['Aba', 'Linha', 'Motivo', 'Detalhe', 'Banco', 'Valor', 'Data', 'Item'];
  return '﻿' + [cab.join(';'), ...linhas.map(l => [l.aba, l.linha, l.motivo, l.detalhe, l.banco, l.valor, l.data, l.item].map(celulaCsv).join(';'))].join('\n');
}

export function csvConferencia(grupos: GrupoConferencia[]): string {
  const n = (v: number) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const cab = ['Banco', 'Competência', 'Qtd planilha', 'Soma planilha', 'Qtd gravada', 'Soma gravada', 'Dif. qtd', 'Dif. soma'];
  return '﻿' + [cab.join(';'), ...grupos.map(g => [g.banco, g.competencia, g.qtdPlanilha, n(g.somaPlanilha), g.qtdGravada, n(g.somaGravada), g.difQtd, n(g.difSoma)].map(celulaCsv).join(';'))].join('\n');
}

// ---------- Importar só o que falta ----------

const normItem = (s?: string) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

/** Número do documento (coluna Dcto.) gravado no lançamento: só os dígitos, sem zeros à esquerda; vazio = sem Dcto. */
export const dctoDoLancamento = (m: Partial<Movimento>) =>
  String((m as any)?.documentoBanco?.documento ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');

/** Linhas da planilha que ainda não existem no app (cada linha conta: rateios repetidos valem como várias).
 *  Comparação: data de pagamento (senão vencimento) + valor + filial + descrição + conta + sentido + Dcto.
 *  - descrição: aceita o item gravado pelo importador antigo de Contas a Pagar ("Item - Forma de Pagamento");
 *  - conta: a mesma conta (mesmaConta: número da conta ou nome); sentido: entrada/saída pela classificação;
 *  - Dcto: quando os dois lados têm o número, ele precisa ser igual; se um lado não tem, compara sem ele (o par de
 *    mesmo Dcto é usado primeiro).
 *  Não muda a reimportação (id arquivo + aba + linha). Quem chama já filtra mês e tipo. */
/** Mesma conta; os dois sem conta (ex.: despesa ainda sem banco) também contam como iguais. */
const mesmaContaOuAmbasVazias = (a?: string | null, b?: string | null) => (!String(a ?? '').trim() && !String(b ?? '').trim()) || mesmaConta(a, b);

export function linhasQueFaltam(planilha: LinhaConvertida[], app: Movimento[]): LinhaConvertida[] {
  const data = (m: Partial<Movimento>) => (m.dataPagamento || m.dataVencimento || m.dataLancamento || '').slice(0, 10);
  const base = (m: Partial<Movimento>) => `${data(m)}|${Math.round((Number(m.valor) || 0) * 100)}|${normItem(m.filial)}|${sentidoDoLancamento(m)}`;
  const porChave = new Map<string, Movimento[]>();
  for (const m of app) {
    const k = `${base(m)}|${normItem(m.item)}`;
    porChave.set(k, [...(porChave.get(k) ?? []), m]);
  }
  const usados = new Set<Movimento>();
  const consumir = (k: string, l: Partial<Movimento>) => {
    const doc = dctoDoLancamento(l);
    const candidatos = (porChave.get(k) ?? []).filter(m => !usados.has(m) && mesmaContaOuAmbasVazias(m.banco, l.banco));
    const compativeis = candidatos.filter(m => { const d = dctoDoLancamento(m); return !doc || !d || d === doc; });
    const achado = compativeis.find(m => !!doc && dctoDoLancamento(m) === doc) ?? compativeis[0];
    if (!achado) return false;
    usados.add(achado);
    return true;
  };
  return planilha.filter(l => {
    const m = l.movimento;
    const k = `${base(m)}|${normItem(m.item)}`;
    const kAntigo = m.formaPagamento ? `${base(m)}|${normItem(`${m.item} - ${m.formaPagamento}`)}` : '';
    return !(consumir(k, m) || (kAntigo && consumir(kAntigo, m)));
  });
}

// ---------- Já importada: pelo id ou pelo conteúdo ----------

/** Lançamento já gravado que corresponde à linha da planilha (mostrado como "Já importada"). */
export type JaImportada = { idExistente: string; conta: string; data: string; como: 'id' | 'conteúdo' };
const dataBr = (d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d);
export const detalheJaImportada = (j: JaImportada) =>
  `Já importada: lançamento existente${j.conta ? ` na conta ${j.conta}` : ''}${j.data ? ` em ${dataBr(j.data)}` : ''}; não é gravada de novo`;

const dataDaLinha = (m: Partial<Movimento>) => String(m.dataPagamento || m.dataVencimento || m.dataLancamento || '').slice(0, 10);
const chaveConteudo = (m: Partial<Movimento>) => `${dataDaLinha(m)}|${Math.round((Number(m.valor) || 0) * 100)}|${normItem(m.item)}`;

/** Linhas da planilha que já estão no banco. Cada lançamento existente vale para UMA linha:
 *  1) mesmo id (formato novo) ou, no formato antigo (arquivo + aba + linha, sem hash), mesmo id E mesmo conteúdo;
 *  2) senão, a chave de conteúdo: conta + data (pagamento, senão vencimento) + valor ao centavo + descrição normalizada.
 *  Linhas repetidas na planilha (rateios) contam uma a uma: duas iguais no arquivo e uma no banco → uma entra.
 *  Linhas do extrato não contam. */
export function linhasJaImportadas(linhas: LinhaConvertida[], existentes: Partial<Movimento>[]): Map<string, JaImportada> {
  const out = new Map<string, JaImportada>();
  const validos = (existentes ?? []).filter(m => m?.id && m.origem !== 'extrato');
  const porId = new Map(validos.map(m => [String(m.id), m]));
  const usados = new Set<Partial<Movimento>>();
  const marcar = (l: LinhaConvertida, m: Partial<Movimento>, como: JaImportada['como']) => {
    usados.add(m);
    out.set(l.movimento.id, { idExistente: String(m.id), conta: String(m.banco ?? ''), data: dataDaLinha(m), como });
  };
  const resto: LinhaConvertida[] = [];
  for (const l of linhas) {
    const novo = porId.get(l.movimento.id);
    const antigo = porId.get(idSemHash(l.movimento.id));
    if (novo && !usados.has(novo)) marcar(l, novo, 'id');
    else if (antigo && !usados.has(antigo) && chaveConteudo(antigo) === chaveConteudo(l.movimento) && mesmaContaOuAmbasVazias(antigo.banco, l.movimento.banco)) marcar(l, antigo, 'id');
    else resto.push(l);
  }
  const porChave = new Map<string, Partial<Movimento>[]>();
  for (const m of validos) if (!usados.has(m)) { const k = chaveConteudo(m); porChave.set(k, [...(porChave.get(k) ?? []), m]); }
  for (const l of resto) {
    const achado = (porChave.get(chaveConteudo(l.movimento)) ?? []).find(m => !usados.has(m) && mesmaContaOuAmbasVazias(m.banco, l.movimento.banco));
    if (achado) marcar(l, achado, 'conteúdo');
  }
  return out;
}

/** Aviso de nome de arquivo repetido: lançamentos já gravados com o prefixo deste arquivo (chaveDoArquivo) que NÃO
 *  correspondem a nenhuma linha desta planilha — outro arquivo com o mesmo nome. null = nada a avisar. */
export function avisoNomeRepetido(chave: string, doMesmoNome: Partial<Movimento>[], jaImportadas: Map<string, JaImportada>): { texto: string; linhas: number; contas: string[] } | null {
  const usados = new Set([...jaImportadas.values()].map(j => j.idExistente));
  const doNome = (doMesmoNome ?? []).filter(m => m?.id && String(m.id).startsWith(`${chave}-`) && m.origem !== 'extrato');
  if (!doNome.length || doNome.every(m => usados.has(String(m.id)))) return null;
  const contas = [...new Set(doNome.map(m => String(m.banco ?? '').trim()).filter(Boolean))].sort();
  return {
    linhas: doNome.length, contas,
    texto: `Já existe um arquivo com este nome importado em ${doNome.length} linha${doNome.length === 1 ? '' : 's'}${contas.length ? ` (conta ${contas.join(', ')})` : ''}. Renomeie ou confirme que é outra planilha.`,
  };
}

/** Padrão LIKE (Postgres) dos ids gravados com o prefixo do arquivo; "_" e "%" do nome são literais. */
export const padraoIdsDoArquivo = (chave: string) => `${chave.replace(/[\\%_]/g, c => `\\${c}`)}-%`;

// ---------- Ficha Sócio: crédito na ficha do sócio ----------

export type CreditoFicha = { socio: string; data: string; competencia: string; valor: number; descricao: string; chave: string; linha: string };

/** Linhas com a conta "Ficha Sócio" (sem pendência): além da despesa na empresa de origem (o próprio lançamento),
 *  geram um crédito na ficha do sócio indicado. A chave (competência, aba, linha e valor) evita lançar o mesmo
 *  crédito duas vezes ao reimportar a planilha. Valores negativos (estornos) não geram crédito e são devolvidos à parte. */
export function creditosDeFicha(linhas: LinhaConvertida[]): { creditos: CreditoFicha[]; ignoradas: LinhaConvertida[] } {
  const creditos: CreditoFicha[] = [];
  const ignoradas: LinhaConvertida[] = [];
  for (const l of linhas) {
    // RETIRADA, REEMBOLSO/CUSTAS e APENAS EXECUÇÃO nunca geram crédito (a retirada debita a ficha pela classificação).
    if (l.pendencias.length || l.semCredito || !ehContaFicha(l.movimento.banco) || !l.socio) continue;
    const m = l.movimento;
    if (!(m.valor > 0)) { ignoradas.push(l); continue; }
    const competencia = /^\d{4}-\d{2}$/.test(m.competencia ?? '') ? m.competencia! : competenciaPadrao(m);
    const chave = `${competencia}|${l.aba}|L${l.linha}|${Math.round(m.valor * 100)}`;
    creditos.push({
      socio: l.socio, data: (m.dataPagamento || m.dataVencimento || m.dataLancamento || '').slice(0, 10), competencia, valor: m.valor, chave,
      linha: `${l.aba} L${l.linha}`,
      descricao: `Importação Ficha Sócio: ${m.item || m.planoContas || ''}${m.empresaNome ? ` (${m.empresaNome})` : ''} [ref:${chave}]`,
    });
  }
  return { creditos, ignoradas };
}
