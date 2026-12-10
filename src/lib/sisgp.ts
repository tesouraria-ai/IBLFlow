// Programação SISGP (layout "SISGP"): títulos PENDENTES de cada empresa viram lançamentos em aberto no app (Contas a
// Pagar), com plano e banco SUGERIDOS e um nível de confiança. Regras puras: a leitura do arquivo e a prévia não gravam
// nada; a gravação é uma função à parte (aplicarProgramacaoSisgp, em sisgp-gravacao.ts).
//
// Nenhuma linha some em silêncio: cada linha lida cai em exatamente um balde da prévia (somaDosBaldes = linhas lidas).
// A empresa é sempre a da aba; a filial nunca descarta o título (sem casamento, grava o texto do SISGP e pendência).
// Todo título com PENDENTE recebe um plano (nunca fica sem); a confiança diz o quanto ele precisa de revisão.
import { mesmoDado } from './igualdade-dados';
import { buscarSaidaPagamento, camposDespesaConciliada, camposLinhaVinculada } from './ixc-sincronizacao';
import { RAZOES_POR_EMPRESA, ehRazaoSocial } from './classificador';
import { chaveDeFilial } from './cadastro-empresa-filial';
import { normalizar, socioIndicado, SOCIOS } from './socios';
import { converterValor } from './importacao-planilha';
import type { XlsxSheetData } from './xlsx-parser';

/** Cabeçalhos que identificam o layout SISGP (comparados sem acento, maiúsculas e pontuação). */
/** Baixa do título no SISGP (aba Programação): valor, data e usuário que baixou. Só para título PAGO com valor e data. */
export type BaixaOrigemSisgp = { valor: number; data: string; usuario: string };
export const baixaDoSisgp = (l: { status: string; valorBaixa?: number | null; dataBaixa?: string; usuario?: string }): BaixaOrigemSisgp | undefined =>
  l.status === 'PAGO' && Number(l.valorBaixa) > 0 && l.dataBaixa ? { valor: Number(l.valorBaixa), data: l.dataBaixa, usuario: l.usuario ?? '' } : undefined;
export const CABECALHOS_SISGP =['dataVencimento', 'natureza', 'fornecedor_historico', 'valorOriginal', 'valorBaixa', 'dataBaixa', 'numeroTitulo', 'OBS'] as const;
const chave = (s: unknown) => normalizar(String(s ?? '').replace(/[_.:/\-]+/g, ' ')).replace(/\s+/g, ' ').trim();
/** Sem acento, maiúsculas, espaço simples: a comparação de nomes (natureza, fornecedor, emitente, plano). */
export const chaveNome = (s: unknown) => chave(s).toUpperCase();
const escapar = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Detecção: a aba tem todos os cabeçalhos do SISGP. */
export function ehLayoutSisgp(cabecalhos: string[]): boolean {
  const ch = new Set(cabecalhos.map(c => chave(c)));
  return CABECALHOS_SISGP.every(c => ch.has(chave(c)));
}

/** Empresas do arquivo SISGP (nome da aba). */
export const EMPRESAS_SISGP_PADRAO = ['ATALAIA', 'H3', 'LA', 'M2', 'OLIVEIRA', 'RA', 'VE'] as const;
/** Data inicial padrão da tela de importação. Títulos com vencimento anterior só são contados na prévia. */
export const INICIO_SISGP_PADRAO = '2026-12-01';

/** Conta principal de cada empresa (banco sugerido quando nada mais se aplica). Catálogo "sisgp_conta_principal" sobrepõe. */
export const CONTA_PRINCIPAL_PADRAO: Readonly<Record<string, string>> = {
  ATALAIA: 'ATALAIA / 38827-0', H3: 'NOVO REP. / 37212-9', LA: 'AUGUSTO CORREA / 26809-7', M2: 'BRAGANÇA / 38370-8',
  OLIVEIRA: 'CASTANHAL / 32334-9', RA: 'AÇAILÂNDIA / 21754-9', VE: 'DOM ELISEU / 29270-2',
};

/** Naturezas do SISGP com plano de nome diferente (chave normalizada → plano). Fixo. */
export const DE_PARA_NATUREZA_PADRAO: Readonly<Record<string, string>> = {
  'PUBLICIDADE E PROPAGANDA': 'Publicidade e Propaganda (Marketing)',
  'PERMULTAS': 'Publicidade e Propaganda (Marketing)',
  'PERMUTAS': 'Publicidade e Propaganda (Marketing)',
  'ALUGUEL DE MAQUINAS E EQUIPAMENTOS': 'Aluguel - Maquinas e Equipamentos',
  'OUTROS DESPESAS OPERACIONAIS': 'Outras Despesas Operacionais',
  'MATERIAL ROTA': 'Material Rota / Backbone',
  'TRANSFERENCIA BANCARIA ENTRE FILIAIS': 'Transferencias bancarias entre filiais',
  'SALARIO': 'Salarios a Pagar',
};

/** Plano de permuta (descrição com PERMUTA/PERMULTA). */
export const PLANO_PERMUTA = 'Publicidade e Propaganda (Marketing)';
/** Último recurso quando nenhuma regra acha plano. */
export const PLANO_ULTIMO_RECURSO = 'Outras Despesas Operacionais';
/** Nomes das contas usadas pelas regras de banco (iguais aos do cadastro do app). */
export const CONTA_FICHA_SOCIO = 'Ficha Sócio';
export const CONTA_DINHEIRO_SISGP = 'Dinheiro';

/** Fornecedores genéricos: nunca usam o histórico do fornecedor (bancos, fazendas, receita, prefeituras, INSS e as
 *  empresas do grupo). */
const GENERICOS = /\b(BANCO|BRADESCO|ITAU|SANTANDER|CAIXA|BB|SECRETARIA|FAZENDA|ESTADO|RECEITA FEDERAL|PREFEITURA|INSS|SEFAZ|PGFN|DETRAN|CARTORIO)\b/;
export function ehFornecedorGenerico(descricao: string): boolean {
  if (GENERICOS.test(chaveNome(descricao))) return true;
  const razoes = Object.values(RAZOES_POR_EMPRESA).flat();
  const nome = chaveNome(textoDoFornecedor(descricao));
  return razoes.some(r => ehRazaoSocial(nome, r));
}

/** Descrição como fica no app: quebras de linha e tabulações viram espaço, espaços repetidos saem. */
export const descricaoSisgp = (s: unknown) => String(s ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
/** Código do fornecedor: o número antes do primeiro " - " ("4288 - NOME" → "4288"). */
export const codigoFornecedor = (descricao: string): string => (descricao.match(/^\s*(\d+)\s*-/)?.[1]) ?? '';
/** Nome do fornecedor: o texto entre o código e o próximo " - ". */
export const textoDoFornecedor = (descricao: string): string => descricao.replace(/^\s*\d+\s*-\s*/, '').split(' - ')[0] ?? '';
/** Nome do fornecedor para a revisão (sem os escapes do Excel). */
export const fornecedorParaRevisao = (descricao: string): string => textoDoFornecedor(String(descricao ?? '').replace(/_x[0-9a-f]{4}_/gi, ' ').replace(/\s+/g, ' ').trim());
/** Descrição para a revisão: sem os escapes do Excel (_x000D_ etc.), sem o código e sem o nome do fornecedor repetido. */
export function descricaoParaRevisao(descricao: string): string {
  let t = String(descricao ?? '').replace(/_x[0-9a-f]{4}_/gi, ' ').replace(/\s+/g, ' ').trim();
  t = t.replace(/^\d+\s*-\s*/, '');
  const f = textoDoFornecedor(t);
  if (f && t.toUpperCase().startsWith(f.toUpperCase())) t = t.slice(f.length).replace(/^\s*-\s*/, '');
  return t.trim();
}
/** Descrição sem "Parcela x/y": a mesma para todas as parcelas de um contrato. */
export const baseDoContrato = (descricao: string): string => chaveNome(descricao.replace(/\bparcela\s*\d+\s*\/\s*\d+\b/i, '').replace(/\s+-\s*$/, ''));
/** Chave do título para ligar parcelas: o NF ("NF:<número>") quando existe; senão a descrição sem a parcela. */
export function chaveDoTitulo(descricao: string): string {
  const nf = descricao.match(/\bNF\s*[:.]?\s*(\d+)/i)?.[1];
  return nf ? `NF${nf}` : `CONTRATO ${baseDoContrato(descricao)}`;
}
/** Chave de escolha salva pelo analista: fornecedor + NF (ou fornecedor + descrição sem "Parcela n/m"). */
export const chaveEscolha = (codigo: string, descricao: string) => `${codigo}|${chaveDoTitulo(descricao)}`;

/** Data do SISGP: número do Excel, "DD/MM/AAAA" ou "AAAA-MM-DD". Vazio quando não reconhecida. */
/** Número de série de data do Sheets/Excel (dia 0 = 30/12/1899; a fração de hora é ignorada). '' se fora da faixa. */
export function dataDeSerial(n: number): string {
  if (!Number.isFinite(n) || n < 20000 || n > 80000) return '';
  return new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000).toISOString().slice(0, 10);
}

const dataCivilValida = (ano: number, mes: number, dia: number) =>
  mes >= 1 && mes <= 12 && dia >= 1 && dia <= new Date(Date.UTC(ano, mes, 0)).getUTCDate();
const doisDigitos = (n: number) => String(n).padStart(2, '0');

/** Data da aba SISGP (mesma função para a importação manual e a automática). Aceita número de série, dd/mm/aaaa e
 *  aaaa-mm-dd, com ou sem hora. Nunca usa new Date(texto): dd/mm/aaaa é sempre dia primeiro. '' se não for data válida. */
export function dataSisgp(v: unknown): string {
  if (typeof v === 'number') return dataDeSerial(v);
  const t = String(v ?? '').trim();
  const sufixoHora = '(?:[ T]+\\d{1,2}:\\d{2}(?::\\d{2})?)?';
  const br = t.match(new RegExp(`^(\\d{1,2})/(\\d{1,2})/(\\d{4})${sufixoHora}$`));
  if (br) {
    const dia = Number(br[1]), mes = Number(br[2]), ano = Number(br[3]);
    return dataCivilValida(ano, mes, dia) ? `${ano}-${doisDigitos(mes)}-${doisDigitos(dia)}` : '';
  }
  const iso = t.match(new RegExp(`^(\\d{4})-(\\d{2})-(\\d{2})${sufixoHora}$`));
  if (iso) {
    const ano = Number(iso[1]), mes = Number(iso[2]), dia = Number(iso[3]);
    return dataCivilValida(ano, mes, dia) ? `${ano}-${doisDigitos(mes)}-${doisDigitos(dia)}` : '';
  }
  return '';
}

/** VAZIA: linha em branco da aba (nenhum número de título nem descrição). */
export type StatusSisgp = 'PENDENTE' | 'PAGO' | 'CANCELADO' | 'OUTRO' | 'VAZIA';
export type LinhaSisgp = {
  empresa: string; linha: number; numeroTitulo: string; status: StatusSisgp; vencimento: string; valor: number | null;
  natureza: string; descricao: string; codigoFornecedor: string; emitente: string; dataLancamento: string;
  centroCusto: string; bancoOrigem: string; dataBaixa: string;
  /** Quem deu a baixa no SISGP (LOJA, TESOURARIA, nome) e o valor da baixa. */
  usuario?: string; valorBaixa?: number | null;
  /** Colunas extras da aba (quando existem): título, status no SISGP, quem lançou e o último movimento. */
  idTitulo?: string; statusSisgp?: string; lancadoPor?: string; ultimoMovimentoPor?: string; ultimoMovimentoEm?: string;
  /** Chave explícita da escolha salva (despesas: por fornecedor). Sem ela, vale codigo|descrição. */
  chaveEscolha?: string;
};

const campo = (l: Record<string, unknown>, nome: string) => {
  const k = Object.keys(l).find(c => chave(c) === chave(nome));
  return k ? l[k] : undefined;
};

export type LeituraSisgp = {
  /** Todas as linhas de dados das abas SISGP (inclusive as em branco, com status VAZIA). */
  linhas: LinhaSisgp[];
  /** Todas as abas do arquivo: SISGP (com a contagem de linhas) ou ignorada (não é o layout). */
  abas: { nome: string; empresa: string; sisgp: boolean; linhas: number }[];
};

/** Lê as abas: as SISGP viram linhas (empresa = nome da aba); as demais aparecem em `abas` como ignoradas. */
/** Coluna que traz a empresa de cada linha no arquivo de aba única (além dos cabeçalhos do SISGP). */
export const CABECALHO_EMPRESA = 'Empresa';
export const temColunaEmpresa = (cabecalhos: string[]): boolean => cabecalhos.some(c => chave(c) === chave(CABECALHO_EMPRESA));

/** Lê as abas. Formato 1 (uma aba por empresa): a empresa é o nome da aba. Formato 2 (aba com a coluna "Empresa"): a
 *  empresa de cada linha é a célula; o nome da aba é ignorado. As linhas saem ordenadas pela empresa (estável), para os
 *  dois formatos gerarem a mesma prévia. A validação da empresa é feita no planejador (empresa não reconhecida). */
export function lerLinhasSisgp(abas: XlsxSheetData[]): LeituraSisgp {
  const linhas: LinhaSisgp[] = [];
  const lista: LeituraSisgp['abas'] = [];
  for (const aba of abas) {
    const sisgp = ehLayoutSisgp(aba.cabecalhos);
    const porColuna = sisgp && temColunaEmpresa(aba.cabecalhos);
    const empresaDaAba = chaveNome(aba.nome);
    const contagem = new Map<string, number>();
    for (const l of aba.linhas as Record<string, unknown>[]) {
      const empresa = porColuna ? chaveNome(campo(l, CABECALHO_EMPRESA)) : empresaDaAba;
      contagem.set(empresa, (contagem.get(empresa) ?? 0) + 1);
      if (!sisgp) continue;
      const obs = chaveNome(campo(l, 'OBS'));
      const descricao = descricaoSisgp(campo(l, 'fornecedor_historico'));
      const numero = String(campo(l, 'numeroTitulo') ?? '').trim();
      const status: StatusSisgp = !numero && !descricao ? 'VAZIA'
        : obs === 'PENDENTE' ? 'PENDENTE' : obs === 'PAGO' ? 'PAGO' : obs === 'CANCELADO' ? 'CANCELADO' : 'OUTRO';
      linhas.push({
        empresa, linha: Number(l.__LINHA ?? 0), numeroTitulo: numero, status,
        vencimento: dataSisgp(campo(l, 'dataVencimento')), valor: converterValor(campo(l, 'valorOriginal')),
        natureza: descricaoSisgp(campo(l, 'natureza')), descricao, codigoFornecedor: codigoFornecedor(descricao),
        emitente: descricaoSisgp(campo(l, 'emitente')), dataLancamento: dataSisgp(campo(l, 'dataLancamento')),
        centroCusto: descricaoSisgp(campo(l, 'Centro de custo')), bancoOrigem: descricaoSisgp(campo(l, 'banco') ?? campo(l, 'conta')),
        dataBaixa: dataSisgp(campo(l, 'dataBaixa')),
        usuario: descricaoSisgp(campo(l, 'usuario')), valorBaixa: converterValor(campo(l, 'valorBaixa')),
        idTitulo: descricaoSisgp(campo(l, 'idTitulo')), statusSisgp: descricaoSisgp(campo(l, 'statusSisgp')), lancadoPor: descricaoSisgp(campo(l, 'lancadoPor')),
        ultimoMovimentoPor: descricaoSisgp(campo(l, 'ultimoMovimentoPor')), ultimoMovimentoEm: dataSisgp(campo(l, 'ultimoMovimentoEm')),
      });
    }
    if (!sisgp) { lista.push({ nome: aba.nome, empresa: empresaDaAba, sisgp: false, linhas: aba.linhas.length }); continue; }
    if (!porColuna) { lista.push({ nome: aba.nome, empresa: empresaDaAba, sisgp: true, linhas: aba.linhas.length }); continue; }
    for (const [empresa, n] of contagem) lista.push({ nome: `${aba.nome} · ${empresa || '(sem empresa)'}`, empresa, sisgp: true, linhas: n });
  }
  const ordem = (e: string) => { const k = (EMPRESAS_SISGP_PADRAO as readonly string[]).indexOf(e); return k >= 0 ? k : EMPRESAS_SISGP_PADRAO.length; };
  linhas.sort((a, b) => ordem(a.empresa) - ordem(b.empresa));
  return { linhas, abas: lista };
}

/** Contexto do cadastro e do app que as regras usam. */
export type ContextoSisgp = {
  /** Saídas do extrato (movimentos origem extrato) para casar pagamentos da tesouraria. Sem elas, nada é conciliado. */
  candidatosExtrato?: readonly { id: string; updated_at: string; dados: Record<string, any> }[];
  /** Data inicial digitada na tela (AAAA-MM-DD): vencimentos anteriores só são contados. */
  inicio: string;
  contaPrincipal: Readonly<Record<string, string>>;
  /** Natureza normalizada → plano (padrão + catálogo "sisgp_de_para_plano"). */
  deParaNatureza: Readonly<Record<string, string>>;
  /** Planos oficiais: nome e categoria (classificação). Nunca se cria plano na importação. */
  planos: readonly { nome: string; categoria: string }[];
  /** Filiais aceitas por empresa (cadastro: filiais do grupo + extras + das contas + já usadas em lançamentos). */
  filiais: readonly { empresa: string; filial: string }[];
  /** Nomes das contas bancárias do cadastro. */
  contas: readonly string[];
  /** Escolhas salvas pelo analista (catálogo sisgp_escolha): chaveEscolha → plano. */
  escolhas?: Readonly<Record<string, string>>;
  /** Escolhas de banco salvas pelo analista (catálogo sisgp_escolha_banco): chaveEscolha → banco. */
  escolhasBanco?: Readonly<Record<string, string>>;
  /** Período de baixa (dataBaixa) das baixas pela LOJA a trazer como pagas no Dinheiro; null = não trazer. */
  pagosDinheiro?: { inicio: string; fim: string } | null;
  /** Lançamentos do app (histórico do fornecedor, parcelas anteriores e pagamentos). */
  movimentos: readonly Record<string, any>[];
  /** Índice por código do fornecedor (a prévia o monta uma vez; sem ele, cada busca varre os lançamentos). */
  porCodigo?: ReadonlyMap<string, readonly Record<string, any>[]>;
  socios?: readonly string[];
};

const MESES_HISTORICO = 6;
const mesAnterior = (ym: string, n: number) => { const [a, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(a!, m! - 1 - n, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
/** Campos do lançamento: os do nível de cima (leitura achatada) e os de dados (jsonb). */
// Sem `dados` aninhado, o registro já está achatado: devolve o próprio objeto (sem copiar).
const CAMPOS = (m: Record<string, any>): Record<string, any> => (m.dados ? { ...m, ...m.dados } : m);
const codigoDoMovimento = (c: Record<string, any>): string => codigoFornecedor(String(c.item ?? ''));
const planoNome = (nome: string, ctx: ContextoSisgp) => ctx.planos.find(p => chaveNome(p.nome) === chaveNome(nome))?.nome;
const emAberto = (m: Record<string, any>) => { const c = CAMPOS(m); return !c.dataPagamento && c.situacaoPagamento !== 'cancelada' && c.status !== 'rejeitado' && c.status !== 'conciliado'; };
/** Selecionado ou válido para pagamento: a atualização do SISGP não sobrescreve (vira pendência "mudou no SISGP"). */
const aprovadoParaPagamento = (c: Record<string, any>) => ['valida', 'selecionada'].includes(String(c.situacaoPagamento ?? ''));
/** Enviado ao banco: a mesma regra de enviadoAoBanco (aprovacoes.ts), sem importar o módulo do app aqui. Protegido: não
 *  atualiza, não cancela e não marca pago pela sincronização. */
const enviadoProtegido = (c: Record<string, any>) => Boolean(c.marcadoPagamento);
/** Baixa da sincronização que o app acompanha quando o SISGP estorna e refaz a baixa: não conciliada, não enviada ao banco,
 *  não selecionada/válida para pagamento e não alterada pelo analista (alteradoPor SISGP). Senão, fica como pendência. */
const baixaSincronizadaCorrigivel = (c: Record<string, any>) => !!c.sisgp?.pagoPelaSincronizacao && c.status !== 'conciliado' && !c.conciliadoCom
  && !enviadoProtegido(c) && !aprovadoParaPagamento(c) && c.alteradoPor === 'SISGP';
/** Colunas extras iguais às já gravadas? (se não, só atualiza o registro, sem contar como mudança.) */
const mesmosExtras = (gravado: Record<string, any> | undefined, novo: Record<string, string> | undefined) => mesmoDado(gravado ?? {}, novo ?? {});
/** Índice dos lançamentos por código do fornecedor, com os campos já achatados (uma vez por prévia). */
export function indexarPorCodigo(movimentos: readonly Record<string, any>[]): Map<string, Record<string, any>[]> {
  const idx = new Map<string, Record<string, any>[]>();
  for (const m of movimentos) {
    const c = CAMPOS(m);
    const cod = codigoDoMovimento(c);
    if (!cod) continue;
    let lista = idx.get(cod);
    if (!lista) idx.set(cod, lista = []);
    // Guarda o registro achatado sem o `dados` aninhado (CAMPOS não copia de novo ao consultar o índice).
    const { dados: _dados, ...achatado } = c;
    lista.push(achatado);
  }
  return idx;
}
/** Chave do título de um lançamento do app, calculada uma vez por registro (cache por objeto). */
const cacheChaveRegistro = new WeakMap<object, string>();
const chaveDoRegistro = (c: Record<string, any>): string => {
  let v = cacheChaveRegistro.get(c);
  if (v === undefined) { v = chaveDoTitulo(String(c.item ?? '')); cacheChaveRegistro.set(c, v); }
  return v;
};
/** Lançamentos de um fornecedor: pelo índice quando existe; senão, varredura (mesmo resultado). */
const doCodigo = (ctx: ContextoSisgp, cod: string): readonly Record<string, any>[] =>
  ctx.porCodigo ? (ctx.porCodigo.get(cod) ?? []) : ctx.movimentos.filter(m => codigoDoMovimento(CAMPOS(m)) === cod);

export const ORIGENS_PLANO = ['escolha salva', 'escolhido pelo analista', 'permuta', 'descrição forte', 'natureza', 'parcela anterior', 'histórico do fornecedor', 'palavra da descrição', 'histórico fraco do fornecedor', 'último recurso', 'sem plano'] as const;
export type OrigemPlano = typeof ORIGENS_PLANO[number];
/** Origens do banco sugerido, na ordem das regras. */
export const ORIGENS_BANCO = ['escolha salva', 'escolhido pelo analista', 'ficha do sócio na descrição', 'permuta (Dinheiro)', 'histórico de pagamentos', 'fornecedor sócio', 'conta principal', 'baixa pela LOJA (dinheiro)'] as const;
export type OrigemBanco = typeof ORIGENS_BANCO[number];

export type Confianca = 'alta' | 'media' | 'baixa';

/** Planos usados pela descrição forte (existem no catálogo; se faltar algum, a regra não se aplica). */
export const PLANO_ESTORNO = 'Estornos';
const PLANO_COMBUSTIVEL = 'Combustiveis e Lubrificantes';
const PLANO_COMISSAO = 'Comissão';
/** Fornecedor pessoa física: o nome do fornecedor não tem LTDA, ME, EIRELI, EPP nem S.A. Sem código, não é pessoa física. */
export const ehPessoaFisica = (descricao: string): boolean => {
  if (!codigoFornecedor(descricao)) return false;
  return !/\bLTDA\b|\bME\b|\bEIRELI\b|\bEPP\b|\bS A\b|\bSA\b/.test(chaveNome(textoDoFornecedor(descricao)));
};
export const CONFIANCAS: readonly Confianca[] = ['baixa', 'media', 'alta'];

/** Palavras da descrição que indicam o plano (regra antiga, mantida). A ordem importa. */
const PALAVRAS_PLANO: [(d: string) => boolean, string][] = [
  [d => /\bSMART OLT\b/.test(d), 'Despesas com Sistemas'],
  [d => /\bAGUA\b|SANEAMENTO|COSANPA/.test(d), 'Água'],
  [d => /\bDIFAL\b/.test(d), 'ICMS Difal'],
  [d => /PARCELAMENTO/.test(d) && /\bICMS\b|ESTADUAL|SEFAZ|\bDAE\b/.test(d), 'Parcelamento Estadual'],
  [d => /PARCELAMENTO/.test(d) && /FEDERAL|PGFN|SIMPLES/.test(d), 'Parcelamento Federal'],
  [d => /\bICMS\b/.test(d), 'ICMS Normal'],
  [d => ehDas(d), 'DAS - Simples Nacional'],
  [d => /\bIPVA\b|LICENCIAMENTO/.test(d), 'Licenciamento Veículos'],
  [d => /CONSORCIO/.test(d), 'Consórcios'],
  [d => /FINANCIAMENTO/.test(d), 'Financiamentos'],
  [d => /ENERGIA|EQUATORIAL/.test(d), 'Energia'],
  [d => /ALUGUEL/.test(d), 'Aluguel'],
  [d => /\bFGTS\b/.test(d), 'FGTS Folha'],
  [d => /\bINSS\b|\bGPS\b/.test(d), 'INSS (GPS)'],
  [d => /\bIRRF\b/.test(d), 'IRRF-PF'],
  [d => /TARIFA/.test(d), 'Tarifas Bancárias'],
  [d => /ABASTEC|COMBUSTIV/.test(d), 'Combustiveis e Lubrificantes'],
  [d => /SALARIO|FOLHA DE PAGAMENTO|DIARIAS/.test(d), 'Salarios a Pagar'],
];
/** DAS como palavra isolada em contexto de imposto ("DAS", "DAS MENSAL", "PAGTO DAS", "SIMPLES NACIONAL"). Não casa
 *  "SIND DAS EMP DE TRANSP" (o DAS ali faz parte do nome de outra entidade). */
export function ehDas(d: string): boolean {
  // Só termos de imposto: "DAS SIMPLES", "SIMPLES NACIONAL", "DOCUMENTO DE ARRECADACAO". O DAS isolado não basta
  // ("MARIA DAS DORES" é nome de pessoa, não imposto).
  return /\bDAS SIMPLES\b/.test(d) || /SIMPLES NACIONAL/.test(d) || /DOCUMENTO DE ARRECADACAO/.test(d);
}

/** Grupos de material pelos itens da descrição (sem acento, maiúsculas). O grupo com mais itens vence; empate = baixa. */
const GRUPOS_MATERIAL: { plano: string; palavras: string[] }[] = [
  { plano: 'Material Rota / Backbone', palavras: ['CFOA', 'CABO ASU', 'CAIXA DE EMENDA', 'PARAFUSO OLHAL', 'ALCA PREFORMADA', 'CORDOALHA'] },
  { plano: 'Material de Instalação e Manutenção', palavras: ['CABO DROP', 'CONECTOR', 'ONU', 'ROTEADOR', 'ESTICADOR'] },
  { plano: 'Material Suporte Tecnico', palavras: ['ESCADA', 'CANETA DE LIMPEZA', 'FERRAMENTA', 'MALETA', 'KIT VENDA'] },
  { plano: 'EPI', palavras: ['CAPACETE', 'JUGULAR', 'LUVA', 'BOTA', 'CINTO'] },
  { plano: 'Maquinas e Equipamentos', palavras: ['SMARTPHONE', 'CELULAR', 'NOTEBOOK', 'COMPUTADOR', 'IMPRESSORA'] },
];

const achaPlano = (nome: string, planos: readonly { nome: string }[]) => planos.find(p => chaveNome(p.nome) === chaveNome(nome))?.nome;

/** Descrição forte (regra validada pela supervisão, vale antes da natureza): textos que definem o plano sozinhos.
 *  (a) falta de viabilidade / devolução da primeira mensalidade / crédito ou pagamento referente ao crédito → Estornos
 *      (alta); só "ESTORNO" sem essas palavras → Estornos (média);
 *  (b) ABASTECIMENTO ou COMBUSTIVEL → Combustíveis, salvo quando traz AGUA ou ESGOTO;
 *  (c) COMISSÃO com fornecedor pessoa física → Comissão. */
export function descricaoForte(descricao: string, planos: readonly { nome: string }[]): { plano: string; confianca: Confianca } | undefined {
  const d = chaveNome(descricao);
  const estorno = /FALTA DE VIABILIDADE|SEM VIABILIDADE|DEVOLUCAO (DA )?PRIMEIRA MENSALIDADE|PAGAMENTO REFERENTE AO CREDITO|CREDITO REFERENTE/.test(d) ? 'alta'
    : /\bESTORN/.test(d) ? 'media' : undefined;
  if (estorno) { const p = achaPlano(PLANO_ESTORNO, planos); if (p) return { plano: p, confianca: estorno }; }
  if (/ABASTECIMENTO|COMBUSTIVEL/.test(d) && !/AGUA|ESGOTO/.test(d)) { const p = achaPlano(PLANO_COMBUSTIVEL, planos); if (p) return { plano: p, confianca: 'alta' }; }
  if (/COMISSAO/.test(d) && ehPessoaFisica(descricao)) { const p = achaPlano(PLANO_COMISSAO, planos); if (p) return { plano: p, confianca: 'alta' }; }
  return undefined;
}

/** Palavras validadas pela supervisão (média): depois da natureza e do histórico forte, antes das palavras antigas.
 *  "PLACA" só conta com MOTO, CARRO, VEÍCULO ou MOBI; as demais expressões bastam sozinhas. */
export function planoDasPalavrasValidadas(descricao: string, planos: readonly { nome: string }[]): string | undefined {
  const d = chaveNome(descricao);
  const veiculo = /\bMOTO\b|\bCARRO\b|\bVEICULO\b|\bMOBI\b/.test(d);
  const regras: [boolean, string][] = [
    [/\bBATERIAS?\b|BORRACHARIA|VULCANIZA|REMENDO DE PNEU|CONCERTO DO PNEU|CONSERTO DO PNEU|TROCA DE OLEO|PASTILHA DE FREIO/.test(d) || (/\bPLACA\b/.test(d) && veiculo), 'Manut. E Conservação de Veículos'],
    [/LAVA CAR|LAVA JATO|LAVAGENS? (DO|DE|DA) (CARRO|MOTO)/.test(d), 'Manut. E Conservação de Veículos'],
    [/\bDRIVERS?\b|\bLAMPADAS?\b|PAINEL LED|REPARO NA LOJA/.test(d), 'Manutenção Maquinas e Equip.'],
    [/MANTIMENTOS|COMPRA QUINZENAL|COMPRA MENSAL DA LOJA|\bGALOES?\b|AGUA MINERAL|PAPEL HIGIENICO|\bDETERGENTE\b/.test(d), 'Uso e Consumo'],
    [/\bRESMA\b|PAPEL A4|\bTONNER\b|\bTONER\b|TINTA IMPRESSORA|STAR INK|MATERIAL DE ESCRITORIO/.test(d), 'Materiais de Escritório'],
  ];
  for (const [ok, nome] of regras) {
    if (!ok) continue;
    const achado = achaPlano(nome, planos);
    if (achado) return achado;
  }
  return undefined;
}

/** Palavras novas (sem acento, maiúsculas). Devolve o plano do catálogo e se houve empate entre grupos de material. */
export function planoDasPalavrasNovas(descricao: string, planos: readonly { nome: string }[]): { plano: string; empate: boolean } | undefined {
  const d = chaveNome(descricao);
  const unicas: [RegExp, string][] = [
    [/\bHONORARIO/, 'Honorários'],
    [/\bAGUAS?\b|SANEAMENTO|COSANPA/, 'Água'],
    [/\bUNIMED\b|PLANO DE SAUDE/, 'Plano de Saude'],
    [/\bODONTO/, 'Plano Odontologico'],
    [/\bFAXINA\b|\bLIMPEZA\b/, 'Limpeza e Conservação'],
  ];
  // "CANETA DE LIMPEZA" é material de suporte, não serviço de limpeza.
  for (const [re, nome] of unicas) {
    const texto = nome === 'Limpeza e Conservação' ? d.replace(/CANETA DE LIMPEZA/g, ' ') : d;
    if (!re.test(texto)) continue;
    const achado = achaPlano(nome, planos);
    if (achado) return { plano: achado, empate: false };
  }
  const contagem = GRUPOS_MATERIAL.map(g => ({ g, n: g.palavras.filter(p => new RegExp(`\\b${escapar(p)}\\b`).test(d)).length }));
  const maximo = Math.max(0, ...contagem.map(c => c.n));
  if (maximo === 0) return undefined;
  const topos = contagem.filter(c => c.n === maximo);
  for (const c of topos) {
    const achado = achaPlano(c.g.plano, planos);
    if (achado) return { plano: achado, empate: topos.length > 1 };
  }
  return undefined;
}

/** Plano pela palavra da descrição (regra antiga). "RETIRADA <nome>" → o plano "Retirada <Nome...>" do catálogo. */
export function planoDaPalavra(descricao: string, planos: readonly { nome: string }[]): string | undefined {
  const d = chaveNome(descricao);
  const retirada = d.match(/\bRETIRADA\s+([A-Z]+)/);
  if (retirada) {
    const achado = planos.find(p => { const n = chaveNome(p.nome); return n.startsWith('RETIRADA ') && n.split(' ')[1] === retirada[1]; });
    if (achado) return achado.nome;
  }
  for (const [regra, nome] of PALAVRAS_PLANO) {
    if (!regra(d)) continue;
    const achado = achaPlano(nome, planos);
    if (achado) return achado;
  }
  return undefined;
}

/** Consenso do histórico: o plano mais usado, se ≥80% dos lançamentos. */
function consenso(planosUsados: string[]): { plano: string; n: number; total: number } | undefined {
  if (!planosUsados.length) return undefined;
  const cont = new Map<string, number>();
  for (const p of planosUsados) cont.set(p, (cont.get(p) ?? 0) + 1);
  const [topo, n] = [...cont.entries()].sort((a, b) => b[1] - a[1])[0]!;
  return n / planosUsados.length >= 0.8 ? { plano: topo, n, total: planosUsados.length } : undefined;
}

export type SugestaoPlano = {
  plano: string; origem: OrigemPlano; conferir: boolean; confianca: Confianca; motivo?: string;
  /** Plano do histórico (parcela anterior ou fornecedor) quando diverge do plano escolhido. */
  historicoSugeria?: string; evidencia?: string;
};

/** Plano de uma linha, na ordem: escolha salva; permuta; descrição forte (estorno, combustível, comissão de pessoa física);
 *  natureza do SISGP; histórico forte, quando a natureza não define (parcela anterior do mesmo título, depois o fornecedor
 *  ≥3 e ≥80%); palavras validadas (veículo, lavagem, drivers, uso e consumo, escritório); palavras antigas; palavras novas;
 *  plano mais frequente do fornecedor com histórico fraco; Outras Despesas Operacionais.
 *  Confiança: alta = escolha salva, permuta, descrição forte (estorno com viabilidade, combustível, comissão), natureza sem
 *  divergência; média = histórico, palavra, natureza que diverge do histórico; baixa = histórico fraco, último recurso,
 *  empate de material, retirada de outro sócio. */
export function sugerirPlano(l: LinhaSisgp, ctx: ContextoSisgp, idAtual?: string): SugestaoPlano {
  const escolha = (ctx.escolhas ?? {})[l.chaveEscolha ?? chaveEscolha(l.codigoFornecedor, l.descricao)];
  if (escolha && planoNome(escolha, ctx)) return { plano: planoNome(escolha, ctx)!, origem: 'escolha salva', conferir: false, confianca: 'alta', motivo: 'escolha salva do analista' };

  // Histórico: parcelas do mesmo título (mesma empresa, fornecedor e NF/descrição) e, sem elas, o fornecedor.
  let hist: { plano: string; origem: OrigemPlano; evidencia: string } | undefined;
  const chaveT = chaveDoTitulo(l.descricao);
  const doFornecedor = l.codigoFornecedor ? doCodigo(ctx, l.codigoFornecedor).filter(m => { const c = CAMPOS(m); return String(m.id) !== idAtual && !!c.planoContas; }) : [];
  if (l.codigoFornecedor) {
    const parcelas = doFornecedor.filter(m => { const c = CAMPOS(m); return c.empresaNome === l.empresa && chaveDoRegistro(c) === chaveT; });
    const cp = consenso(parcelas.map(m => String(CAMPOS(m).planoContas)));
    if (cp && planoNome(cp.plano, ctx)) hist = { plano: planoNome(cp.plano, ctx)!, origem: 'parcela anterior', evidencia: `${cp.n} de ${cp.total} parcelas anteriores` };
    else if (!ehFornecedorGenerico(l.descricao) && l.vencimento) {
      const ini = mesAnterior(l.vencimento.slice(0, 7), MESES_HISTORICO);
      const fim = mesAnterior(l.vencimento.slice(0, 7), 1);
      const lanc = doFornecedor.filter(m => { const c = CAMPOS(m); const comp = String(c.competencia ?? String(c.dataVencimento ?? '').slice(0, 7)); return comp >= ini && comp <= fim; });
      const ch = lanc.length >= 3 ? consenso(lanc.map(m => String(CAMPOS(m).planoContas))) : undefined;
      if (ch && planoNome(ch.plano, ctx)) hist = { plano: planoNome(ch.plano, ctx)!, origem: 'histórico do fornecedor', evidencia: `${ch.n} de ${ch.total} lançamentos` };
    }
  }

  // Natureza: de-para fixo (quando o plano existe no catálogo), senão o nome igual ao do catálogo.
  const nat = chaveNome(l.natureza);
  const naturezaPlano = nat ? (planoNome(ctx.deParaNatureza[nat] ?? DE_PARA_NATUREZA_PADRAO[nat] ?? '', ctx) ?? planoNome(l.natureza, ctx)) : undefined;

  const permuta = /PERMUTA|PERMULTA/.test(chaveNome(l.descricao)) ? planoNome(PLANO_PERMUTA, ctx) : undefined;
  const forte = descricaoForte(l.descricao, ctx.planos);
  const palavraValidada = planoDasPalavrasValidadas(l.descricao, ctx.planos);
  const palavraAntiga = planoDaPalavra(l.descricao, ctx.planos);
  const palavraNova = planoDasPalavrasNovas(l.descricao, ctx.planos);
  // Fornecedor com histórico fraco: o plano mais frequente dele (sem o título atual).
  const frequente = (() => {
    if (!l.codigoFornecedor) return undefined;
    // Conta pelo texto do plano e resolve o nome do catálogo uma vez por texto distinto (mesmo resultado).
    const crus = new Map<string, number>();
    for (const m of doFornecedor) { const t = String(CAMPOS(m).planoContas); crus.set(t, (crus.get(t) ?? 0) + 1); }
    const cont = new Map<string, number>();
    for (const [t, n] of crus) { const p = planoNome(t, ctx); if (p) cont.set(p, (cont.get(p) ?? 0) + n); }
    if (!cont.size) return undefined;
    const total = [...cont.values()].reduce((s, n) => s + n, 0);
    const [topo, n] = [...cont.entries()].sort((a, b) => b[1] - a[1])[0]!;
    return { plano: topo, n, total };
  })();

  let plano: string | undefined; let origem: OrigemPlano = 'sem plano'; let evidencia: string | undefined;
  let confianca: Confianca = 'baixa'; const motivos: string[] = [];
  if (permuta) { plano = permuta; origem = 'permuta'; confianca = 'alta'; motivos.push('permuta na descrição'); }
  else if (forte) { plano = forte.plano; origem = 'descrição forte'; confianca = forte.confianca; motivos.push('regra da descrição'); }
  else if (naturezaPlano) { plano = naturezaPlano; origem = 'natureza'; confianca = 'alta'; motivos.push('natureza do SISGP'); }
  else if (hist) { plano = hist.plano; origem = hist.origem; evidencia = hist.evidencia; confianca = 'media'; motivos.push(`${hist.origem} (${hist.evidencia})`); }
  else if (palavraValidada) { plano = palavraValidada; origem = 'palavra da descrição'; confianca = 'media'; motivos.push('palavra da descrição'); }
  else if (palavraAntiga) { plano = palavraAntiga; origem = 'palavra da descrição'; confianca = 'media'; motivos.push('palavra da descrição'); }
  else if (palavraNova) {
    plano = palavraNova.plano; origem = 'palavra da descrição'; confianca = palavraNova.empate ? 'baixa' : 'media';
    motivos.push(palavraNova.empate ? 'empate entre grupos de material na descrição' : 'palavra da descrição');
  } else if (frequente) {
    plano = frequente.plano; origem = 'histórico fraco do fornecedor'; evidencia = `${frequente.n} de ${frequente.total} lançamentos`; confianca = 'baixa';
    motivos.push(`histórico fraco do fornecedor (${evidencia}): plano mais frequente`);
  } else {
    plano = planoNome(PLANO_ULTIMO_RECURSO, ctx); origem = 'último recurso'; confianca = 'baixa';
    motivos.push('sem evidência na natureza, no histórico nem na descrição');
  }
  if (!plano) { // catálogo sem o último recurso: o título continua com o plano do catálogo mais parecido possível
    plano = ctx.planos[0]?.nome; origem = 'último recurso'; confianca = 'baixa';
    motivos.push('plano de último recurso ausente do catálogo');
  }

  // Natureza que diverge do histórico: a natureza fica, com confiança média e o plano do histórico à vista.
  let historicoSugeria: string | undefined;
  if ((origem === 'natureza' || origem === 'permuta') && hist && plano && chaveNome(hist.plano) !== chaveNome(plano)) {
    historicoSugeria = hist.plano;
    if (origem === 'natureza') { confianca = 'media'; motivos.push(`histórico sugeria ${hist.plano} (${hist.evidencia})`); }
    else motivos.push(`histórico sugeria ${hist.plano} (${hist.evidencia})`);
  }
  if (plano && /^RETIRADA /i.test(plano)) {
    const socio = socioIndicado([textoDoFornecedor(l.descricao)], ctx.socios ?? SOCIOS);
    const primeiro = (s: string) => chaveNome(s).split(' ')[0];
    if (!socio || primeiro(socio) !== primeiro(plano.slice('Retirada '.length))) { confianca = 'baixa'; motivos.push('alerta: retirada para fornecedor que não é o sócio'); }
  }
  return { plano: plano ?? '', origem, conferir: confianca !== 'alta', confianca, motivo: motivos.join('; ') || undefined, historicoSugeria, evidencia };
}

export type SugestaoBanco = { banco: string; origem: OrigemBanco };
/** Banco sugerido: escolha salva do analista; (a) "FICHA DO SÓCIO" na descrição; (b) PERMUTA/PERMULTA → Dinheiro;
 *  (c) pagamentos anteriores do fornecedor na mesma empresa (≥2 e ≥80% no mesmo banco); (d) fornecedor é sócio →
 *  Ficha Sócio; (e) conta principal da empresa. */
export function sugerirBanco(l: LinhaSisgp, ctx: ContextoSisgp): SugestaoBanco {
  const escolhido = (ctx.escolhasBanco ?? {})[chaveEscolha(l.codigoFornecedor, l.descricao)];
  if (escolhido) return { banco: escolhido, origem: 'escolha salva' };
  const desc = chaveNome(l.descricao);
  if (/FICHA DO SOCIO|FICHA SOCIO/.test(desc)) return { banco: CONTA_FICHA_SOCIO, origem: 'ficha do sócio na descrição' };
  if (/PERMUTA|PERMULTA/.test(desc)) return { banco: CONTA_DINHEIRO_SISGP, origem: 'permuta (Dinheiro)' };
  if (l.codigoFornecedor && l.vencimento) {
    const ini = mesAnterior(l.vencimento.slice(0, 7), MESES_HISTORICO);
    const pagos = doCodigo(ctx, l.codigoFornecedor).filter(m => {
      const c = CAMPOS(m);
      return c.empresaNome === l.empresa && c.dataPagamento && String(c.dataPagamento).slice(0, 7) >= ini && c.banco;
    }).map(m => String(CAMPOS(m).banco));
    const c = pagos.length >= 2 ? consenso(pagos) : undefined;
    if (c) return { banco: c.plano, origem: 'histórico de pagamentos' };
  }
  if (socioIndicado([textoDoFornecedor(l.descricao)], ctx.socios ?? SOCIOS)) return { banco: CONTA_FICHA_SOCIO, origem: 'fornecedor sócio' };
  return { banco: ctx.contaPrincipal[l.empresa] ?? CONTA_PRINCIPAL_PADRAO[l.empresa] ?? '', origem: 'conta principal' };
}

/** Filial do cadastro da empresa da aba para o emitente ("Filial - ABEL  FIGUEIREDO" → "Filial - Abel Figueiredo").
 *  Compara sem acento, maiúsculas, prefixo "Filial -" e espaços extras. undefined = não cadastrada. */
export function filialDoEmitente(l: LinhaSisgp, ctx: ContextoSisgp): string | undefined {
  const k = chaveDeFilial(l.emitente);
  if (!k) return undefined;
  return ctx.filiais.find(f => f.empresa === l.empresa && chaveDeFilial(f.filial) === k)?.filial;
}

/** ID do lançamento no app: "sisgp-<empresa>-<numeroTitulo>". Reimportar o mesmo título não duplica. */
export const idSisgp = (empresa: string, numeroTitulo: string) => `sisgp-${chaveNome(empresa).toLowerCase().replace(/\s+/g, '')}-${numeroTitulo}`;

export type ItemSisgp = {
  id: string; empresa: string; numeroTitulo: string; vencimento: string; competencia: string; valor: number;
  descricao: string; filial: string; banco: string; bancoOrigem: OrigemBanco; bancoConferir: true;
  plano: string; planoOrigem: OrigemPlano; classificacao: string; planoConferir: boolean; planoMotivo?: string;
  confianca: Confianca; motivoConfianca: string;
  historicoSugeria?: string; evidencia?: string;
  /** Baixa pelo caixa (LOJA): criada paga no Dinheiro com a data e o valor da baixa; valorOriginal do SISGP guardado. */
  pagoDinheiro?: { dataPagamento: string; valorBaixa: number; valorOriginal: number; usuario: string };
  /** PAGO pela tesouraria no SISGP e criado já pago no app (aguardando extrato). */
  pagoSisgp?: { dataPagamento: string; valorBaixa: number; valorOriginal: number; usuario: string };
  /** Saída do extrato casada com este pagamento da tesouraria: a linha e a despesa são conciliadas juntas na gravação. */
  par?: ParSisgp;
  sisgp: {
    /** Colunas extras (gravadas em criar e atualizar; não contam como mudança no SISGP). */
    extras?: { idTitulo: string; statusSisgp: string; lancadoPor: string; ultimoMovimentoPor: string; ultimoMovimentoEm: string };
    /** OBS do SISGP na última leitura (PENDENTE, PAGO, CANCELADO): levado junto em criar e atualizar. */
    situacaoOrigem?: string;
    numeroTitulo: string; codigoFornecedor: string; chaveTitulo: string; naturezaOriginal: string; emitente: string; dataLancamento: string; centroCusto?: string;
    filialConferir: boolean; planoOrigem: OrigemPlano; evidencia?: string; historicoSugeria?: string; planoConferir: boolean;
    confianca: Confianca; motivoConfianca: string; bancoOrigem: OrigemBanco; bancoConferir: true;
    /** Valor estimado (zero/vazio no SISGP): selo; valorAdefinir = sem referência (valor 0,00). */
    valorEstimado: boolean; valorAdefinir: boolean; origemEstimativa?: string;
    /** Valor que o SISGP (ou a estimativa) gravou: se o valor do lançamento diferir, o analista alterou. */
    valorGravado: number; confiancaSemValor: Confianca;
    /** Despesas SISGP: chave do fornecedor (código ou "nome:…") e a chave da escolha salva. */
    chaveFornecedor?: string; chaveEscolha?: string;
    /** Despesas SISGP: fornecedor, descrição do título e o texto "Abatimento título…" da aba. */
    fornecedor?: string; descricaoTitulo?: string; textoAbatimento?: string;
    /** Conta da tesouraria quando a saída do extrato saiu de outra conta da empresa (a despesa fica na conta da saída). */
    contaPagamento?: string;
  };
};
export type Pendencia = { empresa: string; numeroTitulo: string; motivo: string; descricao: string };
/** Par do pagamento da tesouraria com a saída do extrato: chave comum, a linha (com a versão conferida) e a data do pagamento. */
export type ParSisgp = { chave: string; linhaId: string; linhaVersao: string; linhaDados: Record<string, any>; pagamento: string; despesaId: string; bancoSaida: string; contaPagamento: string };
export const QUEM_CONCILIA_SISGP = 'SISGP (automático)';
export const camposDespesaParSisgp = (par: ParSisgp, agora: string, pagamento: string) => camposDespesaConciliada(par.chave, agora, pagamento, QUEM_CONCILIA_SISGP);
/** A linha do extrato (par.linhaDados) passa a ser só o lado banco da despesa: vinculadoA, valor guardado em valorOriginal e
 *  valor 0 (mescla igual à conciliação normal). Sem isso o valor cheio conta de novo no total do mês. */
export const camposLinhaParSisgp = (par: ParSisgp, agora: string) => camposLinhaVinculada(par.linhaDados, par.chave, agora, par.despesaId, QUEM_CONCILIA_SISGP);

/** Baldes da prévia por empresa. Cada linha lida cai em exatamente um deles (ver somaDosBaldes). */
export type ResumoEmpresaSisgp = {
  lidas: number;
  criar: number; atualizar: number; cancelar: number; antesDoInicio: number;
  pagos: number; canceladosSemAcao: number; outros: number; vazias: number;
  semAlteracao: number; conferirNoApp: number;
  /** Baixas pela LOJA (caixa): já existem no app (vinculáveis) e pendências de baixa (tesouraria, outro usuário, diferença). */
  pagosDinheiroExistentes: number; pagosDinheiroPendencia: number;
  /** PAGO pela TESOURARIA sem programação SISGP no app: só contado (não cria, não pede ação). */
  pagosTesouraria: number;
  /** Despesas de frota (usuário DENISE): ignoradas sempre, não criam nem geram pendência. */
  ignoradosFrota: number;
  /** Empresa fora do grupo ("Não classificada", vazia ou outra): não importada, listada na prévia. */
  naoReconhecida: number;
  /** Ações de pagamento e de restauração, e possíveis duplicados (cada linha conta em um só balde). */
  pagar: number; corrigirBaixa: number; desfazerPagamento: number; restaurar: number; duplicados: number;
  /** Dentro de criar/atualizar (não são baldes): valor estimado, valor a definir e baixas pela LOJA criadas como pagas. */
  valorEstimado: number; valorAdefinir: number; pagosDinheiroCriar: number;
  /** Totais (não são baldes): títulos criados/atualizados, valor, a conferir e pendências. */
  titulos: number; valor: number; semPlano: number; conferir: number; pendencias: number;
  confianca: Record<Confianca, number>;
  porOrigemPlano: Record<OrigemPlano, number>; porOrigemBanco: Record<OrigemBanco, number>;
};
/** Baixa pelo caixa que já existe no app: não é criada; pode ser vinculada (grava dados.sisgp no lançamento existente). */
export type JaExistenteSisgp = {
  id: string; existenteId: string; versao: string; dadosAtuais: Record<string, any>; item: ItemSisgp;
  numeroTitulo: string; empresa: string; valor: number; dataPagamento: string; descricao: string;
};
export type PlanoProgramacao = {
  criar: ItemSisgp[];
  /** `aposValidacao`: o lançamento estava válido ou selecionado e o SISGP mudou valor, vencimento ou descrição (fica
   *  registrado em historicoAlteracoes; a situação não muda). */
  atualizar: { id: string; item: ItemSisgp; versao: string; dadosAtuais: Record<string, any>; aposValidacao?: import('./sisgp-alteracoes').MudancaSisgpAposValidacao }[];
  cancelar: { id: string; numeroTitulo: string; motivo: string; versao: string; dadosAtuais: Record<string, any> }[];
  pagoNoSisgpEmAbertoNoApp: { id: string; numeroTitulo: string; empresa: string; valor: number }[];
  /** PAGO pela tesouraria no SISGP e em aberto no app: marca como pago (aguardando extrato), sem conciliar. */
  pagar: { id: string; numeroTitulo: string; versao: string; dadosAtuais: Record<string, any>; dataPagamento: string; valorBaixa: number; banco: string; usuario: string; par?: ParSisgp;
    /** Descrição do SISGP (histórico) e o código do fornecedor dela: o item passa a ser este quando difere do atual. */
    descricao?: string; codigoFornecedor?: string }[];
  /** Pago pela sincronização (tesouraria), não conciliado e não tratado pelo analista, cuja baixa no SISGP mudou (estornada e
   *  refeita com outra data ou valor): o app acompanha a baixa nova. Guarda o valor anterior da programação (valorAnterior,
   *  não sobrescrito) e a baixa anterior. Se a descrição também mudou, vai junto (uma só escrita, com a versão conferida). */
  corrigirBaixa: { id: string; numeroTitulo: string; versao: string; dadosAtuais: Record<string, any>; dataPagamento: string; valorBaixa: number; banco: string; usuario: string; par?: ParSisgp;
    descricao?: string; codigoFornecedor?: string }[];
  /** Só a descrição do SISGP mudou: (a) já pago pela sincronização (tesouraria), não conciliado; ou (b) título PENDENTE
   *  em aberto que o analista não tratou. Grava só o item e os campos derivados dele (dados.sisgp) e, em (b), as colunas
   *  extras quando mudaram. Valor, data, plano, banco, classificação e status ficam. Não é balde. */
  atualizarDescricao: { id: string; numeroTitulo: string; versao: string; dadosAtuais: Record<string, any>; descricao: string; codigoFornecedor: string;
    extras?: NonNullable<ItemSisgp['sisgp']['extras']> }[];
  /** Pagos pela tesouraria já criados e ainda aguardando o extrato, que agora casam com uma saída (par). */
  pares: { id: string; versao: string; dadosAtuais: Record<string, any>; par: ParSisgp; descricao?: string; codigoFornecedor?: string }[];
  /** Baixa estornada no SISGP de um pagamento feito pela sincronização (não conciliado): desfaz o pagamento. */
  desfazerPagamento: { id: string; numeroTitulo: string; versao: string; dadosAtuais: Record<string, any> }[];
  /** Cancelado no SISGP que voltou a PENDENTE: restaura a situação anterior. */
  restaurar: { id: string; numeroTitulo: string; versao: string; dadosAtuais: Record<string, any> }[];
  /** Possíveis duplicados (não criados): o título do SISGP e o lançamento do app que casou. */
  duplicados: { numeroTitulo: string; empresa: string; idEncontrado: string; valor: number; vencimento: string }[];
  /** Situação de origem (OBS do SISGP na última leitura) gravada em silêncio, só quando muda. Não é ação nem balde. */
  origem: { id: string; versao: string; dadosAtuais: Record<string, any>; situacaoOrigem: string; baixaOrigem?: BaixaOrigemSisgp | null }[];
  /** Só as colunas extras de um lançamento sem mudança (não é ação nem balde). */
  extras: { id: string; versao: string; dadosAtuais: Record<string, any>; extras: NonNullable<ItemSisgp['sisgp']['extras']> }[];
  pagosJaExistentes: JaExistenteSisgp[];
  /** Linhas de empresa não reconhecida (título, filial, valor): não importadas. */
  naoReconhecidas: { empresaTexto: string; numeroTitulo: string; filial: string; valor: number; status: StatusSisgp }[];
  /** Prévia do Dinheiro por empresa: lançamentos do Dinheiro lidos no período e quantos casaram com títulos. */
  dinheiro: { lidos: Record<string, number>; casados: Record<string, number> };
  antesDoInicio: { qtd: number; valor: number };
  ignoradas: { pagas: number; canceladas: number; outras: number };
  pendencias: Pendencia[];
  porEmpresa: Record<string, ResumoEmpresaSisgp>;
  totais: ResumoEmpresaSisgp;
};

const BALDES = ['criar', 'atualizar', 'cancelar', 'antesDoInicio', 'pagos', 'canceladosSemAcao', 'outros', 'vazias', 'semAlteracao', 'conferirNoApp',
  'pagosDinheiroExistentes', 'pagosDinheiroPendencia', 'pagosTesouraria', 'ignoradosFrota', 'naoReconhecida', 'pagar', 'corrigirBaixa', 'desfazerPagamento', 'restaurar', 'duplicados'] as const;
/** Soma dos baldes: tem de ser igual às linhas lidas da aba (nenhuma linha some). */
export const somaDosBaldes = (r: Pick<ResumoEmpresaSisgp, typeof BALDES[number]>) => BALDES.reduce((s, k) => s + r[k], 0);

const zeros = <K extends string>(chaves: readonly K[]): Record<K, number> => Object.fromEntries(chaves.map(k => [k, 0])) as Record<K, number>;
const vazioResumo = (): ResumoEmpresaSisgp => ({
  lidas: 0, criar: 0, atualizar: 0, cancelar: 0, antesDoInicio: 0, pagos: 0, canceladosSemAcao: 0, outros: 0, vazias: 0,
  semAlteracao: 0, conferirNoApp: 0, pagosDinheiroExistentes: 0, pagosDinheiroPendencia: 0, pagosTesouraria: 0, ignoradosFrota: 0, naoReconhecida: 0, pagar: 0, corrigirBaixa: 0, desfazerPagamento: 0, restaurar: 0, duplicados: 0, valorEstimado: 0, valorAdefinir: 0, pagosDinheiroCriar: 0,
  titulos: 0, valor: 0, semPlano: 0, conferir: 0, pendencias: 0,
  confianca: zeros(CONFIANCAS), porOrigemPlano: zeros(ORIGENS_PLANO), porOrigemBanco: zeros(ORIGENS_BANCO),
});
const centavos = (n: number) => Math.round(n * 100) / 100;

// ---------- Valor estimado: título com valor zero ou vazio no SISGP entra com um valor de referência ----------
const fmtReais = (n: number) => `R$ ${n.toFixed(2).replace('.', ',')}`;
const mesAnoDe = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const dataBrDe = (iso: string) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : 'data não informada');
export const parcelaDaDescricao = (d: string) => { const m = d.match(/parcela\s*(\d+)\s*\/\s*(\d+)/i); return m ? { n: Number(m[1]), total: Number(m[2]) } : undefined; };
/** Chave de conta contrato ("CONTA CONTRATO: n") ou de UC ("UC n") na descrição. */
export const chaveDeConta = (d: string): string | undefined => {
  const c = d.match(/CONTA\s+CONTRATO\s*:?\s*(\d+)/i);
  if (c) return `CC${c[1]}`;
  const u = d.match(/\bUC\s*:?\s*(\d+)/i);
  return u ? `UC${u[1]}` : undefined;
};

export type EstimativaValor = { valor: number; origem: string; referencia: boolean };
const maisRecente = <T extends { data: string }>(lista: T[]): T | undefined => [...lista].sort((a, b) => b.data.localeCompare(a.data))[0];
const dataDoMovimento = (c: Record<string, any>) => String(c.dataVencimento ?? c.competencia ?? '').slice(0, 10);

/** Valor estimado, nesta ordem: (a) parcela anterior do mesmo título no próprio arquivo; (a') a mesma no app; (b) no app,
 *  o último lançamento do mesmo fornecedor, na mesma empresa e filial, com a mesma conta/UC ou a mesma descrição
 *  normalizada; (c) sem referência: 0,00 ("valor a definir"). */
export function estimarValor(l: LinhaSisgp, ctx: ContextoSisgp, arquivo: LinhaSisgp[], idAtual?: string): EstimativaValor {
  const base = chaveDoTitulo(l.descricao);
  const cod = l.codigoFornecedor;
  const doArquivo = arquivo.filter(x => x.empresa === l.empresa && x.codigoFornecedor === cod && x.numeroTitulo !== l.numeroTitulo
    && (x.valor ?? 0) > 0 && !!x.vencimento && x.vencimento <= l.vencimento && chaveDoTitulo(x.descricao) === base);
  if (cod && doArquivo.length) {
    const dep = [...doArquivo].sort((a, b) => b.vencimento.localeCompare(a.vencimento))[0]!;
    const p = parcelaDaDescricao(dep.descricao);
    const valor = dep.valor!;
    return { valor, origem: p ? `parcela ${p.n}/${p.total} de ${mesAnoDe(dep.vencimento)}: ${fmtReais(valor)}` : `lançamento de ${dataBrDe(dep.vencimento)}: ${fmtReais(valor)}`, referencia: true };
  }
  const movs = (cod ? doCodigo(ctx, cod) : []).filter(m => String(m.id) !== idAtual).map(m => ({ c: CAMPOS(m), data: dataDoMovimento(CAMPOS(m)) }))
    .filter(x => Number(x.c.valor) > 0);
  const mesmoTitulo = movs.filter(x => x.c.empresaNome === l.empresa && chaveDoTitulo(String(x.c.item ?? '')) === base);
  const a = maisRecente(mesmoTitulo);
  if (a) return { valor: Number(a.c.valor), origem: `último lançamento do app de ${dataBrDe(a.data)}: ${fmtReais(Number(a.c.valor))}`, referencia: true };
  const filialL = chaveDeFilial(filialDoEmitente(l, ctx) ?? l.emitente);
  const contaL = chaveDeConta(l.descricao);
  const baseL = baseDoContrato(l.descricao);
  const mesmaConta = movs.filter(x => x.c.empresaNome === l.empresa && chaveDeFilial(String(x.c.filial ?? '')) === filialL
    && ((!!contaL && chaveDeConta(String(x.c.item ?? '')) === contaL) || baseDoContrato(String(x.c.item ?? '')) === baseL));
  const b = maisRecente(mesmaConta);
  if (b) return { valor: Number(b.c.valor), origem: `último lançamento do app (${contaL ? `conta/UC ${contaL.replace(/^(CC|UC)/, '')}` : 'mesma descrição'}) de ${dataBrDe(b.data)}: ${fmtReais(Number(b.c.valor))}`, referencia: true };
  return { valor: 0, origem: 'sem referência: valor a definir', referencia: false };
}

// ---------- Baixa pelo caixa da loja: procura a despesa já lançada no Dinheiro (planilha ou outro lançamento) ----------
const diasEntre = (a: string, b: string) => Math.abs((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86400000);
/** Índice das despesas do Dinheiro por empresa e valor em centavos (uma vez por prévia). Cada item guarda a posição
 *  na base, para escolher sempre o primeiro candidato na mesma ordem de antes. */
export function indexarDinheiro(pool: readonly Record<string, any>[]): Map<string, { c: Record<string, any>; k: number }[]> {
  const idx = new Map<string, { c: Record<string, any>; k: number }[]>();
  pool.forEach((c, k) => {
    const chave = `${c.empresaNome}|${Math.round(Number(c.valor) * 100)}`;
    let lista = idx.get(chave);
    if (!lista) idx.set(chave, lista = []);
    lista.push({ c, k });
  });
  return idx;
}

/** Despesa já paga no Dinheiro que corresponde a esta baixa e ainda não foi casada com outro título: (a) número do título
 *  e código do fornecedor na descrição, com valor ±0,01; ou (b) valor ±0,01 e data ±1 dia. Não exige filial. Cada
 *  lançamento do app casa com no máximo um título (`usados`). Busca pelo índice empresa|centavos (sem varredura). */
export function dinheiroJaExiste(l: LinhaSisgp, pago: { dataPagamento: string; valorBaixa: number }, idx: Map<string, { c: Record<string, any>; k: number }[]>, usados: Set<string>): Record<string, any> | undefined {
  const cent = Math.round(pago.valorBaixa * 100);
  const cands: { c: Record<string, any>; k: number }[] = [];
  for (const d of [-1, 0, 1]) {
    for (const x of idx.get(`${l.empresa}|${cent + d}`) ?? []) if (!usados.has(String(x.c.id))) cands.push(x);
  }
  cands.sort((a, b) => a.k - b.k);
  const achado = cands.find(x => !!l.numeroTitulo && new RegExp(`(^|\\D)${l.numeroTitulo}(\\D|$)`).test(String(x.c.item ?? '')) && codigoDoMovimento(x.c) === l.codigoFornecedor)
    ?? cands.find(x => diasEntre(String(x.c.dataPagamento).slice(0, 10), pago.dataPagamento) <= 1);
  if (!achado) return undefined;
  usados.add(String(achado.c.id));
  return achado.c;
}

/** Mudanças do SISGP num lançamento validado ou selecionado: valor, vencimento e descrição, só os que mudaram (antes e
 *  depois). Undefined quando nada mudou. A situação do lançamento não entra aqui: ela é preservada. */
export function mudancasAposValidacao(c: Record<string, any>, valorNovo: number, vencimentoNovo: string, descricaoNova: string):
  import('./sisgp-alteracoes').MudancaSisgpAposValidacao | undefined {
  const campos: import('./sisgp-alteracoes').MudancaSisgpAposValidacao['campos'] = {};
  if (Number(c.valor) !== valorNovo) campos.valor = { de: Number(c.valor), para: valorNovo };
  if (String(c.dataVencimento ?? '') !== vencimentoNovo) campos.dataVencimento = { de: String(c.dataVencimento ?? ''), para: vencimentoNovo };
  if (descricaoMudou(c, descricaoNova)) campos.item = { de: String(c.item ?? ''), para: descricaoNova };
  if (!Object.keys(campos).length) return undefined;
  return { situacao: c.situacaoPagamento === 'selecionada' ? 'selecionada' : 'valida', campos };
}

/** Prévia da programação: o que criar, atualizar, cancelar e o que fica pendente. Não grava. */
export function planejarProgramacaoSisgp(linhas: LinhaSisgp[], ctxEntrada: ContextoSisgp): PlanoProgramacao {
  const ctx: ContextoSisgp = ctxEntrada.porCodigo ? ctxEntrada : { ...ctxEntrada, porCodigo: indexarPorCodigo(ctxEntrada.movimentos) };
  const plano: PlanoProgramacao = {
    criar: [], atualizar: [], cancelar: [], pagoNoSisgpEmAbertoNoApp: [], pagar: [], corrigirBaixa: [], atualizarDescricao: [], pares: [], desfazerPagamento: [], restaurar: [], duplicados: [], extras: [], origem: [], pagosJaExistentes: [], naoReconhecidas: [], dinheiro: { lidos: {}, casados: {} }, antesDoInicio: { qtd: 0, valor: 0 },
    ignoradas: { pagas: 0, canceladas: 0, outras: 0 }, pendencias: [], porEmpresa: {}, totais: vazioResumo(),
  };
  const resumo = (e: string) => (plano.porEmpresa[e] ??= vazioResumo());
  // Possível duplicado: lançamento do app com o mesmo título (empresa, código, valor e vencimento ±5 dias), de qualquer origem,
  // inclusive outro título do SISGP já existente (ex.: parcela já conciliada com outro número). O próprio título (mesmo id,
  // que seria só atualizado) não conta. Receitas não contam.
  const duplicadoDoApp = (l: LinhaSisgp, item: ItemSisgp): string | undefined => {
    const candidatos = ctx.porCodigo?.get(l.codigoFornecedor) ?? [];
    const proprio = idSisgp(l.empresa, l.numeroTitulo);
    const achado = candidatos.find(c => String(c.id ?? '') !== proprio && !String(c.classificacao ?? '').toUpperCase().includes('RECEITA') && casaTituloDeLancamento(
      { empresa: l.empresa, vencimento: l.vencimento, valor: item.valor, codigo: l.codigoFornecedor },
      { empresa: String(c.empresaNome ?? '').toUpperCase(), vencimento: String(c.dataVencimento ?? '').slice(0, 10), valor: Number(c.valor ?? 0), codigoFornecedor: l.codigoFornecedor }));
    return achado ? String(achado.id) : undefined;
  };
  const pendencia = (l: LinhaSisgp, motivo: string) => { plano.pendencias.push({ empresa: l.empresa, numeroTitulo: l.numeroTitulo, motivo, descricao: l.descricao }); resumo(l.empresa).pendencias++; };
  const contar = (r: ResumoEmpresaSisgp, item: ItemSisgp) => {
    r.titulos++; r.valor = centavos(r.valor + item.valor);
    if (!item.plano) r.semPlano++;
    if (item.planoConferir) r.conferir++;
    if (item.sisgp.valorAdefinir) r.valorAdefinir++; else if (item.sisgp.valorEstimado) r.valorEstimado++;
    r.confianca[item.confianca]++;
    r.porOrigemPlano[item.planoOrigem]++; r.porOrigemBanco[item.bancoOrigem]++;
  };

  // Despesas já pagas no Dinheiro (planilha ou outros lançamentos): base da busca de duplicidade das baixas pelo caixa.
  // Despesa = classificação diferente de RECEITAS e não transferência (o formaPagamento não decide o sentido). Qualquer status.
  const ehDespesaDinheiro = (c: Record<string, any>) => {
    const cl = chaveNome(c.classificacao);
    return cl !== 'RECEITAS' && !/REPASSE|TRANSFER/.test(`${cl} ${chaveNome(c.planoContas)}`);
  };
  const pool: Record<string, any>[] = ctx.movimentos.map(m => ({ ...CAMPOS(m), id: String(m.id) }) as Record<string, any>).filter(c =>
    c.banco === CONTA_DINHEIRO_SISGP && ehDespesaDinheiro(c) && !!c.dataPagamento && c.situacaoPagamento !== 'cancelada' && !String(c.id).startsWith('sisgp-'));
  if (ctx.pagosDinheiro) {
    const pd = ctx.pagosDinheiro;
    for (const c of pool) {
      const d = String(c.dataPagamento).slice(0, 10);
      if (d >= pd.inicio && d <= pd.fim) plano.dinheiro.lidos[c.empresaNome] = (plano.dinheiro.lidos[c.empresaNome] ?? 0) + 1;
    }
  }
  const usados = new Set<string>();
  const idxDinheiro = indexarDinheiro(pool);
  // Lançamentos do SISGP: pelo id novo; o id antigo ("sisgp-<título>") também é reconhecido para não duplicar.
  const porId = new Map<string, Record<string, any>>();
  const legado = new Map<string, Record<string, any>>();
  for (const m of ctx.movimentos) {
    const id = String(m.id ?? '');
    if (!id.startsWith('sisgp-')) continue;
    porId.set(id, m);
    const antigo = id.match(/^sisgp-([^-]+)$/);
    if (antigo) legado.set(`${CAMPOS(m).empresaNome}|${antigo[1]}`, m);
  }
  // Lançamentos já vinculados a um título (dados.sisgp.numeroTitulo, fora da programação sisgp-): casam pelo título.
  const porVinculo = new Map<string, Record<string, any>>();
  for (const m of ctx.movimentos) {
    if (String(m.id ?? '').startsWith('sisgp-')) continue;
    const c = CAMPOS(m);
    const sg = c.sisgp;
    if (!sg?.numeroTitulo) continue;
    const k = `${sg.empresa ?? c.empresaNome}|${sg.numeroTitulo}`;
    if (!porVinculo.has(k)) porVinculo.set(k, m);
  }

  // Cada linha passa por aqui uma vez e cai em exatamente um balde (r.lidas conta todas).
  for (const l of linhas) {
    const r = resumo(l.empresa);
    r.lidas++;
    if (l.status === 'VAZIA') { r.vazias++; continue; }
    // Empresa fora do grupo ("Não classificada", vazia ou outra): não importa; balde próprio e listagem.
    if (!(EMPRESAS_SISGP_PADRAO as readonly string[]).includes(l.empresa)) {
      r.naoReconhecida++;
      plano.naoReconhecidas.push({ empresaTexto: l.empresa || '(vazia)', numeroTitulo: l.numeroTitulo, filial: l.emitente, valor: l.valor ?? 0, status: l.status });
      continue;
    }
    // Frota (usuário DENISE): lançada por outro caminho. Ignorada sempre: não cria, não gera pendência, mesmo com permuta.
    if (chaveNome(l.usuario) === 'DENISE') { r.ignoradosFrota++; continue; }
    const idNovo = idSisgp(l.empresa, l.numeroTitulo);
    const existente = porId.get(idNovo) ?? legado.get(`${l.empresa}|${l.numeroTitulo}`) ?? porVinculo.get(`${l.empresa}|${l.numeroTitulo}`);
    const C = existente ? CAMPOS(existente) : undefined;
    // Situação de origem (OBS do SISGP: PENDENTE, PAGO, CANCELADO) gravada a cada leitura, só quando muda.
    // Baixa na origem (valor e data da aba, e quem baixou): gravada junto, para "falta corrigir" e a regra de loja.
    const baixaNova = baixaDoSisgp(l);
    const sisgpAtual = (existente?.dados ?? existente)?.sisgp ?? {};
    const mudouBaixa = !mesmoDado(sisgpAtual.baixaOrigem, baixaNova);
    if (existente && (String(sisgpAtual.situacaoOrigem ?? '') !== l.status || mudouBaixa)) {
      plano.origem.push({ id: String(existente.id), versao: String(existente.updated_at ?? ''), dadosAtuais: existente.dados ?? existente, situacaoOrigem: l.status, baixaOrigem: baixaNova });
    }

    // Baixa em dinheiro (caixa) dentro do período de baixa: PAGO pela LOJA, ou PAGO com PERMUTA/PERMULTA na descrição
    // (qualquer usuário). Fora do período, PAGO segue como antes (não é criado).
    const pd = ctx.pagosDinheiro;
    const usuarioPago = chaveNome(l.usuario);
    const permuta = l.status === 'PAGO' && /PERMUTA|PERMULTA/.test(chaveNome(l.descricao));
    const noPeriodo = !!pd && l.status === 'PAGO' && !!l.dataBaixa && l.dataBaixa >= pd.inicio && l.dataBaixa <= pd.fim;
    const baixaNoPeriodo = noPeriodo && (usuarioPago === 'LOJA' || permuta);
    // Tesouraria: PAGO no SISGP vira pago no app (aguardando extrato), como no IXC. A LOJA não entra (só vincula ao Dinheiro).
    const pagaTesouraria = l.status === 'PAGO' && usuarioPago === 'TESOURARIA' && !baixaNoPeriodo;
    if (pagaTesouraria && !(l.dataBaixa && l.valorBaixa && l.valorBaixa > 0)) {
      r.pagosDinheiroPendencia++; pendencia(l, 'pago no SISGP pela tesouraria sem data ou valor de baixa — conferir'); continue;
    }
    if (pagaTesouraria && existente) {
      if (emAberto(existente) && enviadoProtegido(C!)) {
        r.pagosDinheiroPendencia++; pendencia(l, 'pago no SISGP pela tesouraria — lançamento enviado ao banco: não marcado como pago (conferir)'); continue;
      }
      if (emAberto(existente)) {
        plano.pagar.push({ id: String(existente.id), numeroTitulo: l.numeroTitulo, versao: String(existente.updated_at ?? ''), dadosAtuais: existente.dados ?? existente,
          dataPagamento: l.dataBaixa, valorBaixa: l.valorBaixa!, banco: String(C!.banco ?? ''), usuario: l.usuario ?? '', descricao: l.descricao, codigoFornecedor: l.codigoFornecedor });
        r.pagar++; continue;
      }
      if (String(C!.situacaoPagamento ?? '') === 'cancelada') { r.pagosDinheiroPendencia++; pendencia(l, 'pago no SISGP — título cancelado no app'); continue; }
      const baixaIgual = String(C!.dataPagamento ?? '').slice(0, 10) === l.dataBaixa && Math.round(Number(C!.valor) * 100) === Math.round(l.valorBaixa! * 100);
      // Pago antes pela sincronização e ainda não conciliado: a descrição do SISGP acompanha o item. Conciliado ou pago por
      // outro caminho: não muda.
      const descMudou = !!C!.sisgp?.pagoPelaSincronizacao && C!.status !== 'conciliado' && !C!.conciliadoCom && descricaoMudou(C!, l.descricao);
      // Baixa da sincronização que o SISGP estornou e refez com outra data ou valor: o app acompanha a baixa nova. Se a
      // descrição também mudou, vai na mesma escrita (uma só versão conferida).
      if (!baixaIgual && baixaSincronizadaCorrigivel(C!)) {
        plano.corrigirBaixa.push({ id: String(existente.id), numeroTitulo: l.numeroTitulo, versao: String(existente.updated_at ?? ''), dadosAtuais: existente.dados ?? existente,
          dataPagamento: l.dataBaixa, valorBaixa: l.valorBaixa!, banco: String(C!.banco ?? ''), usuario: l.usuario ?? '',
          ...(descMudou ? { descricao: l.descricao, codigoFornecedor: l.codigoFornecedor } : {}) });
        r.corrigirBaixa++; continue;
      }
      if (descMudou) {
        plano.atualizarDescricao.push({ id: String(existente.id), numeroTitulo: l.numeroTitulo, versao: String(existente.updated_at ?? ''), dadosAtuais: existente.dados ?? existente,
          descricao: l.descricao, codigoFornecedor: l.codigoFornecedor });
      }
      // Já pago no app: não mexe; só pendência se a data ou o valor divergirem (e a correção acima não valer).
      if (baixaIgual) { r.semAlteracao++; continue; }
      r.pagosDinheiroPendencia++;
      pendencia(l, `já pago no app com data ou valor diferentes (app ${String(C!.dataPagamento ?? '—')} · ${fmtReais(Number(C!.valor))}; SISGP ${l.dataBaixa} · ${fmtReais(l.valorBaixa!)}) — não alterado`);
      continue;
    }
    if (l.status === 'PAGO' && !noPeriodo && !pagaTesouraria) {
      r.pagos++;
      if (existente && emAberto(existente)) plano.pagoNoSisgpEmAbertoNoApp.push({ id: String(existente.id), numeroTitulo: l.numeroTitulo, empresa: l.empresa, valor: Number(C!.valor ?? 0) });
      continue;
    }
    if (noPeriodo && !baixaNoPeriodo && !pagaTesouraria) {
      if (usuarioPago === 'TESOURARIA') {
        // Tesouraria: não cria. Pendência só se o título já existia no app como programação SISGP; senão só contagem.
        if (!existente) r.pagosTesouraria++;
        else {
          r.pagosDinheiroPendencia++;
          pendencia(l, emAberto(existente) ? 'pago no SISGP pela tesouraria — dar baixa/conciliar no app' : 'pago no SISGP pela tesouraria — sem programação em aberto no app');
        }
      } else {
        r.pagosDinheiroPendencia++; pendencia(l, `baixa por ${l.usuario || '(sem usuário)'} — conferir se foi dinheiro`);
      }
      continue;
    }
    if (baixaNoPeriodo) {
      if (existente && !emAberto(existente)) {
        if (String(C!.banco ?? '') === CONTA_DINHEIRO_SISGP) { r.semAlteracao++; continue; }
        r.pagosDinheiroPendencia++; pendencia(l, `baixa diferente no SISGP — o lançamento já tem baixa por ${C!.banco || 'outro banco'}`);
        continue;
      }
      if (!(l.valorBaixa && l.valorBaixa > 0)) { r.pagosDinheiroPendencia++; pendencia(l, 'baixa em dinheiro sem valor de baixa'); continue; }
    }

    if (l.status === 'CANCELADO') {
      if (existente && emAberto(existente) && enviadoProtegido(C!)) {
        r.canceladosSemAcao++; pendencia(l, 'cancelado no SISGP — lançamento enviado ao banco: não cancelado (conferir)');
      } else if (existente && emAberto(existente)) {
        plano.cancelar.push({ id: String(existente.id), numeroTitulo: l.numeroTitulo, motivo: 'cancelado no SISGP', versao: String(existente.updated_at ?? ''), dadosAtuais: existente.dados ?? existente });
        r.cancelar++;
      } else if (existente && (C!.dataPagamento || C!.status === 'conciliado' || C!.conciliadoCom)) {
        r.canceladosSemAcao++; pendencia(l, 'cancelado no SISGP com pagamento no app — conferir');
      } else r.canceladosSemAcao++;
      continue;
    }
    if (l.status !== 'PENDENTE' && !baixaNoPeriodo && !pagaTesouraria) { r.outros++; pendencia(l, `status "${l.status}" não reconhecido`); continue; }
    if (!l.numeroTitulo) { r.outros++; pendencia(l, 'sem número do título'); continue; }
    if (!l.vencimento) { r.outros++; pendencia(l, 'data de vencimento inválida'); continue; }
    // A data inicial vale para a programação em aberto; a baixa pelo caixa segue o período de baixa.
    if (!baixaNoPeriodo && l.vencimento < ctx.inicio) { r.antesDoInicio++; plano.antesDoInicio.qtd++; plano.antesDoInicio.valor = centavos(plano.antesDoInicio.valor + (l.valor ?? 0)); continue; }
    if (existente && l.status === 'PENDENTE' && String(C!.situacaoPagamento ?? '') === 'cancelada' && C!.canceladoSisgp) {
      plano.restaurar.push({ id: String(existente.id), numeroTitulo: l.numeroTitulo, versao: String(existente.updated_at ?? ''), dadosAtuais: existente.dados ?? existente });
      r.restaurar++; continue;
    }
    if (existente && l.status === 'PENDENTE' && C!.dataPagamento && C!.sisgp?.pagoPelaSincronizacao) {
      if (C!.status === 'conciliado' || C!.conciliadoCom) { r.pagosDinheiroPendencia++; pendencia(l, 'baixa estornada no SISGP, mas conciliado no app — conferir'); continue; }
      plano.desfazerPagamento.push({ id: String(existente.id), numeroTitulo: l.numeroTitulo, versao: String(existente.updated_at ?? ''), dadosAtuais: existente.dados ?? existente });
      r.desfazerPagamento++; continue;
    }
    if (existente && !emAberto(existente)) { r.semAlteracao++; continue; } // pago, conciliado ou cancelado no app: não muda

    const id = existente ? String(existente.id) : idNovo;
    const sgAnt = ((C?.sisgp ?? {}) as Record<string, any>);
    // Lançamento que o analista já tratou (alteradoPor diferente de SISGP): plano e banco dele não mudam.
    const tratado = !!C && !!C.alteradoPor && String(C.alteradoPor) !== 'SISGP';
    const valorSisgp = baixaNoPeriodo ? l.valorBaixa! : (l.valor !== null && l.valor > 0 ? l.valor : null);
    // O analista alterou o valor quando o valor do lançamento difere do que o SISGP gravou.
    const alterouValor = !!C && (sgAnt.valorGravado !== undefined ? Number(C.valor) !== Number(sgAnt.valorGravado) : tratado);
    // Válido ou selecionado para pagamento: o SISGP é a fonte. Valor, vencimento e descrição sobem como "atualizar"
    // (registrados no histórico); plano, banco e a situação do lançamento ficam como estão.
    const aprovado = !!existente && !!C && aprovadoParaPagamento(C);
    if (existente && tratado && !aprovado) {
      if (alterouValor && valorSisgp !== null && valorSisgp !== Number(C!.valor)) {
        r.conferirNoApp++; pendencia(l, 'mudou no SISGP — conferir (valor; o analista já alterou o valor e não foi sobrescrito)'); continue;
      }
      if (String(C!.dataVencimento ?? '') !== l.vencimento) {
        r.conferirNoApp++; pendencia(l, 'mudou no SISGP — conferir (vencimento; o lançamento já foi tratado e não foi alterado)'); continue;
      }
    }

    // Valor: o do SISGP quando maior que zero (ou a baixa, no caixa); senão a estimativa. Se o analista alterou, fica o dele.
    const estim = valorSisgp === null ? estimarValor(l, ctx, linhas, id) : undefined;
    const valorGravado = valorSisgp ?? estim!.valor;
    // Válido/selecionado sem valor no SISGP: fica o valor do lançamento (não entra a estimativa).
    const analistaFicou = !!existente && (aprovado ? valorSisgp === null : tratado && alterouValor);
    const valorFinal = analistaFicou ? Number(C!.valor) : valorGravado;
    const estimado = !analistaFicou && valorSisgp === null;
    const valorAdefinir = valorFinal === 0;

    // Filial: a do cadastro quando casa; senão grava o texto do SISGP e pendência (confiança baixa). Nunca descarta.
    const filialCadastro = filialDoEmitente(l, ctx);
    const filial = filialCadastro ?? (descricaoSisgp(l.emitente) || '');
    const filialConferir = !filialCadastro;
    let pl: SugestaoPlano; let bk: SugestaoBanco;
    if (existente && (tratado || aprovado)) {
      pl = { plano: String(C!.planoContas ?? ''), origem: (sgAnt.planoOrigem ?? 'escolhido pelo analista') as OrigemPlano, conferir: false,
        confianca: (sgAnt.confiancaSemValor ?? sgAnt.confianca ?? 'alta') as Confianca, motivo: sgAnt.motivoConfianca, historicoSugeria: sgAnt.historicoSugeria, evidencia: sgAnt.evidencia };
      bk = { banco: String(C!.banco ?? ''), origem: (sgAnt.bancoOrigem ?? 'escolhido pelo analista') as OrigemBanco };
    } else {
      pl = sugerirPlano(l, ctx, id);
      bk = sugerirBanco(l, ctx);
    }
    const pago = baixaNoPeriodo ? { dataPagamento: l.dataBaixa, valorBaixa: valorFinal, valorOriginal: l.valor ?? 0, usuario: l.usuario ?? '' } : undefined;
    const confSemValor: Confianca = filialConferir ? 'baixa' : pl.confianca;
    const confianca: Confianca = estimado ? 'baixa' : confSemValor;
    const motivo = [
      pl.motivo,
      filialConferir ? 'filial não cadastrada' : undefined,
      estimado ? (valorAdefinir ? 'valor a definir (sem referência)' : `valor estimado: ${estim?.origem ?? ''}`) : undefined,
      pago && pago.valorOriginal !== pago.valorBaixa ? `baixa ${fmtReais(pago.valorBaixa)} difere do valor original ${fmtReais(pago.valorOriginal)}` : undefined,
    ].filter(Boolean).join('; ');
    const item: ItemSisgp = {
      id, empresa: l.empresa, numeroTitulo: l.numeroTitulo, vencimento: l.vencimento, competencia: l.vencimento.slice(0, 7), valor: valorFinal,
      descricao: l.descricao, filial, banco: pago ? CONTA_DINHEIRO_SISGP : bk.banco, bancoOrigem: pago ? 'baixa pela LOJA (dinheiro)' : bk.origem, bancoConferir: true,
      plano: pl.plano, planoOrigem: pl.origem, classificacao: ctx.planos.find(p => chaveNome(p.nome) === chaveNome(pl.plano))?.categoria ?? '',
      planoConferir: confianca !== 'alta', planoMotivo: pl.motivo, confianca, motivoConfianca: motivo, historicoSugeria: pl.historicoSugeria, evidencia: pl.evidencia,
      pagoDinheiro: pago,
      pagoSisgp: pagaTesouraria && !existente ? { dataPagamento: l.dataBaixa, valorBaixa: l.valorBaixa!, valorOriginal: l.valor ?? 0, usuario: l.usuario ?? '' } : undefined,
      sisgp: {
        numeroTitulo: l.numeroTitulo, codigoFornecedor: l.codigoFornecedor, chaveTitulo: chaveDoTitulo(l.descricao), naturezaOriginal: l.natureza, situacaoOrigem: l.status,
        emitente: l.emitente, dataLancamento: l.dataLancamento, centroCusto: l.centroCusto, filialConferir, planoOrigem: pl.origem, evidencia: pl.evidencia, historicoSugeria: pl.historicoSugeria,
        planoConferir: confianca !== 'alta', confianca, motivoConfianca: motivo, bancoOrigem: pago ? 'baixa pela LOJA (dinheiro)' : bk.origem, bancoConferir: true,
        valorEstimado: estimado && !valorAdefinir, valorAdefinir, origemEstimativa: estimado ? (estim?.origem ?? '') : undefined,
        valorGravado: analistaFicou ? Number(sgAnt.valorGravado ?? valorGravado) : valorGravado, confiancaSemValor: confSemValor,
        extras: { idTitulo: l.idTitulo ?? '', statusSisgp: l.statusSisgp ?? '', lancadoPor: l.lancadoPor ?? '', ultimoMovimentoPor: l.ultimoMovimentoPor ?? '', ultimoMovimentoEm: l.ultimoMovimentoEm ?? '' },
      },
    };
    if (filialConferir) pendencia(l, `filial não cadastrada — conferir (${l.emitente || '(vazia)'})`);
    if (!pl.plano) pendencia(l, 'sem plano: escolha o plano');

    if (existente) {
      // Válido/selecionado: só valor, vencimento e descrição contam (o resto é do analista e fica).
      const mudou = aprovado ? (Number(C!.valor) !== valorFinal || String(C!.dataVencimento ?? '') !== l.vencimento || descricaoMudou(C!, l.descricao))
        : Number(C!.valor) !== valorFinal || String(C!.dataVencimento ?? '') !== l.vencimento
        || String(C!.planoContas ?? '') !== item.plano || String(C!.banco ?? '') !== item.banco || !!sgAnt.valorEstimado !== item.sisgp.valorEstimado
        || (!!pago && String(C!.dataPagamento ?? '') !== pago.dataPagamento);
      if (!mudou) {
        r.semAlteracao++;
        const extrasMudaram = !mesmosExtras(C!.sisgp?.extras, item.sisgp.extras);
        // Só a descrição mudou: o item acompanha o SISGP quando o analista não tratou o lançamento (e ele não está
        // selecionado/válido para pagamento nem enviado ao banco). Tratado pelo analista: fica como está.
        if (!tratado && descricaoMudou(C!, l.descricao) && !aprovadoParaPagamento(C!) && !enviadoProtegido(C!)) {
          plano.atualizarDescricao.push({ id, numeroTitulo: l.numeroTitulo, versao: String(existente.updated_at ?? ''), dadosAtuais: existente.dados ?? existente,
            descricao: l.descricao, codigoFornecedor: l.codigoFornecedor, ...(extrasMudaram ? { extras: item.sisgp.extras! } : {}) });
        } else if (extrasMudaram) plano.extras.push({ id, versao: String(existente.updated_at ?? ''), dadosAtuais: existente.dados ?? existente, extras: item.sisgp.extras! });
        continue;
      }
      if (enviadoProtegido(C!)) { r.conferirNoApp++; pendencia(l, 'mudou no SISGP — conferir (lançamento enviado ao banco: não alterado)'); continue; }
      const aposValidacao = aprovado ? mudancasAposValidacao(C!, valorFinal, l.vencimento, l.descricao) : undefined;
      plano.atualizar.push({ id, item, versao: String(existente.updated_at ?? ''), dadosAtuais: existente.dados ?? existente, ...(aposValidacao ? { aposValidacao } : {}) });
      r.atualizar++; contar(r, item);
      continue;
    }
    if (pago) {
      // Baixa nova pelo caixa: se já existe no app (planilha, outro lançamento do Dinheiro), não cria: fica "já existe".
      const ja = dinheiroJaExiste(l, pago, idxDinheiro, usados);
      if (ja) {
        plano.dinheiro.casados[l.empresa] = (plano.dinheiro.casados[l.empresa] ?? 0) + 1;
        if (String(ja.sisgp?.numeroTitulo ?? '') === l.numeroTitulo && String(ja.sisgp?.codigoFornecedor ?? '') === l.codigoFornecedor) { r.semAlteracao++; continue; }
        r.pagosDinheiroExistentes++;
        plano.pagosJaExistentes.push({ id: idNovo, existenteId: String(ja.id), versao: String(ja.updated_at ?? ''), dadosAtuais: ja.dados ?? ja, item,
          numeroTitulo: l.numeroTitulo, empresa: l.empresa, valor: pago.valorBaixa, dataPagamento: pago.dataPagamento, descricao: l.descricao });
        continue;
      }
      plano.criar.push(item);
      r.criar++; r.pagosDinheiroCriar++; contar(r, item);
      continue;
    }
    const dup = duplicadoDoApp(l, item);
    if (dup) { plano.duplicados.push({ numeroTitulo: l.numeroTitulo, empresa: l.empresa, idEncontrado: dup, valor: item.valor, vencimento: l.vencimento }); r.duplicados++; pendencia(l, `possível duplicado (lançamento ${dup}) — não criado`); continue; }
    plano.criar.push(item);
    r.criar++; contar(r, item);
  }

  // Totais e os campos de resumo global (somados das empresas).
  for (const r of Object.values(plano.porEmpresa)) {
    const t = plano.totais;
    for (const k of [...BALDES, 'lidas', 'titulos', 'semPlano', 'conferir', 'pendencias', 'valorEstimado', 'valorAdefinir', 'pagosDinheiroCriar'] as const) t[k] += r[k];
    t.valor = centavos(t.valor + r.valor);
    for (const c of CONFIANCAS) t.confianca[c] += r.confianca[c];
    for (const o of ORIGENS_PLANO) t.porOrigemPlano[o] += r.porOrigemPlano[o];
    for (const o of ORIGENS_BANCO) t.porOrigemBanco[o] += r.porOrigemBanco[o];
  }
  parearComExtrato(plano, ctx);
  plano.ignoradas = { pagas: plano.totais.pagos, canceladas: plano.totais.canceladosSemAcao, outras: plano.totais.outros };
  return plano;
}

/** Revisão do analista: por id do item, o plano, o banco e/ou o valor escolhidos. */
export type RevisaoSisgp = Record<string, { plano?: string; banco?: string; valor?: number }>;

/** Aplica a revisão à prévia. Trocar plano ou banco torna a linha alta (escolha do analista). Trocar o valor, ou
 *  confirmar o valor estimado, tira o selo de valor estimado. Não muda o que não foi revisado. */
export function aplicarRevisao(plano: PlanoProgramacao, revisao: RevisaoSisgp, planos: readonly { nome: string; categoria?: string }[]): PlanoProgramacao {
  const ajustar = (item: ItemSisgp): ItemSisgp => {
    const r = revisao[item.id];
    if (!r) return item;
    const novoPlano = r.plano ? planos.find(p => chaveNome(p.nome) === chaveNome(r.plano)) : undefined;
    const trocouPlano = !!novoPlano && novoPlano.nome !== item.plano;
    const trocouBanco = !!r.banco && r.banco !== item.banco;
    const trocouValor = r.valor !== undefined && Number.isFinite(r.valor) && r.valor !== item.valor;
    const confirmouValor = r.valor !== undefined && r.valor === item.valor && item.sisgp.valorEstimado;
    if (!trocouPlano && !trocouBanco && !trocouValor && !confirmouValor) return item;

    const sg = { ...item.sisgp };
    const ajustado: ItemSisgp = { ...item, sisgp: sg };
    if (trocouPlano) {
      ajustado.plano = novoPlano!.nome; ajustado.planoOrigem = 'escolhido pelo analista'; ajustado.planoMotivo = undefined;
      ajustado.classificacao = novoPlano!.categoria ?? item.classificacao; sg.planoOrigem = 'escolhido pelo analista';
    }
    if (trocouBanco) { ajustado.banco = r.banco!; ajustado.bancoOrigem = 'escolhido pelo analista'; sg.bancoOrigem = 'escolhido pelo analista'; }
    if (trocouValor) ajustado.valor = r.valor!;
    if (trocouValor || confirmouValor) { sg.valorEstimado = false; sg.valorAdefinir = false; }

    let confianca: Confianca = sg.confiancaSemValor ?? item.confianca;
    let motivo = item.motivoConfianca.split('; ').filter(p => !p.startsWith('valor ')).join('; ');
    if (trocouPlano || trocouBanco) { confianca = 'alta'; motivo = 'escolhido pelo analista'; }
    ajustado.confianca = confianca; ajustado.motivoConfianca = motivo; ajustado.planoConferir = confianca !== 'alta';
    sg.confianca = confianca; sg.motivoConfianca = motivo; sg.planoConferir = confianca !== 'alta';
    return ajustado;
  };
  return { ...plano, criar: plano.criar.map(ajustar), atualizar: plano.atualizar.map(a => ({ ...a, item: ajustar(a.item) })) };
}

/** Valor a definir: ver sisgp-valor.ts (módulo folha, sem imports, usado pela conciliação). */
export { valorADefinirSisgp } from './sisgp-valor';

/** Itens que a ação da revisão alcança: "titulo" = mesma NF/título; "fornecedor" = mesmo fornecedor nesta importação. */
export function alvosDaRevisao(plano: PlanoProgramacao, id: string, escopo: 'titulo' | 'fornecedor'): string[] {
  const todos = [...plano.criar, ...plano.atualizar.map(a => a.item)];
  const alvo = todos.find(i => i.id === id);
  if (!alvo) return [];
  return todos.filter(i => i.empresa === alvo.empresa && i.sisgp.codigoFornecedor === alvo.sisgp.codigoFornecedor
    && (escopo === 'fornecedor' || i.sisgp.chaveTitulo === alvo.sisgp.chaveTitulo)).map(i => i.id);
}

/** Escolhas a salvar no catálogo: as trocas de plano e de banco feitas na revisão, por fornecedor + NF/título. */
export function escolhasDaRevisao(plano: PlanoProgramacao, revisao: RevisaoSisgp): { tipo: 'sisgp_escolha' | 'sisgp_escolha_banco'; chave: string; valor: string }[] {
  const todos = [...plano.criar, ...plano.atualizar.map(a => a.item)];
  const saida: { tipo: 'sisgp_escolha' | 'sisgp_escolha_banco'; chave: string; valor: string }[] = [];
  for (const item of todos) {
    const r = revisao[item.id];
    if (!r) continue;
    const chaveE = chaveEscolha(item.sisgp.codigoFornecedor, item.descricao);
    if (r.plano && r.plano !== item.plano) saida.push({ tipo: 'sisgp_escolha', chave: chaveE, valor: r.plano });
    if (r.banco && r.banco !== item.banco) saida.push({ tipo: 'sisgp_escolha_banco', chave: chaveE, valor: r.banco });
  }
  return saida;
}

/** Campos gravados no lançamento (tabela movimentos, dados jsonb). Em aberto: sem data de pagamento. Baixa pelo caixa:
 *  paga no Dinheiro, com a data e o valor da baixa. */
/** Regra de exibição do modo "Programação SISGP" em Importar Contas a Pagar: com o bloqueio ligado, só o administrador vê.
 *  Fica aqui (módulo puro) para a tela de importação, que roda no navegador, poder usar sem carregar o código do servidor. */
export const podeVerProgramacaoManual = (config: { bloquearManualAnalistas: boolean }, isAdmin: boolean): boolean =>
  !config.bloquearManualAnalistas || isAdmin;

/** Texto do tooltip/histórico: "Lançado por … · Último movimento por … (dd/mm/aaaa)". Sem colunas extras: undefined. */
export function textoQuemLancou(extras?: { lancadoPor?: string; ultimoMovimentoPor?: string; ultimoMovimentoEm?: string } | null): string | undefined {
  if (!extras || (!extras.lancadoPor && !extras.ultimoMovimentoPor)) return undefined;
  const e = extras.ultimoMovimentoEm ? String(extras.ultimoMovimentoEm) : '';
  const data = /^\d{4}-\d{2}-\d{2}$/.test(e) ? ` (${e.slice(8, 10)}/${e.slice(5, 7)}/${e.slice(0, 4)})` : '';
  return `Lançado por ${extras.lancadoPor || '—'} · Último movimento por ${extras.ultimoMovimentoPor || '—'}${data}`;
}

/** Tesouraria: o PAGO no SISGP casa com a saída do extrato, como no IXC. Uma saída pendente, da mesma conta (ou de outra
 *  conta da empresa), igual ao centavo e com data até 1 dia, concilia o par. Duas ou mais, ou uma já conciliada, deixam o
 *  pagamento aguardando o extrato com pendência. Nada é descartado; quem já está aguardando casa quando a saída entrar. */
function parearComExtrato(plano: PlanoProgramacao, ctx: ContextoSisgp): void {
  const candidatos = ctx.candidatosExtrato ?? [];
  if (!candidatos.length) return;
  const usadas = new Set<string>();
  // Resultado: o par (saída pendente, que é a própria despesa), "conciliada" (a saída já está com outro lançamento: não cria),
  // ou nada (sem saída única: segue como está, com pendência quando há mais de uma).
  const casar = (a: { numeroTitulo: string; descricao: string; empresa: string; conta: string; pagamento: string; valores: number[]; despesaId: string }): ParSisgp | 'conciliada' | undefined => {
    const busca = buscarSaidaPagamento(candidatos.filter(r => !usadas.has(r.id)), { empresa: a.empresa, conta: a.conta, pagamento: a.pagamento, valores: a.valores });
    if (busca.tipo === 'unica') {
      const linha = busca.linhas[0]!;
      usadas.add(linha.id);
      const bancoSaida = String(linha.dados.banco ?? '');
      // Saída em outra conta da empresa: a despesa fica na conta da saída; a da tesouraria vai guardada e o aviso manda corrigir.
      if (busca.outraConta) plano.pendencias.push({ empresa: a.empresa, numeroTitulo: a.numeroTitulo, descricao: a.descricao,
        motivo: `pago no SISGP pela conta ${a.conta}, saída na conta ${bancoSaida} — corrigir no SISGP` });
      return { chave: `SISGP-PAR-${a.empresa}-${a.numeroTitulo}`, linhaId: linha.id, linhaVersao: linha.updated_at, linhaDados: linha.dados, pagamento: a.pagamento, despesaId: a.despesaId,
        bancoSaida, contaPagamento: a.conta };
    }
    if (busca.tipo === 'conciliada') {
      // Nunca cria de novo um pagamento que já está conciliado no extrato com outro lançamento; conferir.
      plano.pendencias.push({ empresa: a.empresa, numeroTitulo: a.numeroTitulo, descricao: a.descricao,
        motivo: `pago no SISGP pela tesouraria: a saída do extrato já está conciliada com outro lançamento (${busca.com || '—'}); não criado — conferir` });
      return 'conciliada';
    }
    if (busca.tipo === 'varias') {
      plano.pendencias.push({ empresa: a.empresa, numeroTitulo: a.numeroTitulo, descricao: a.descricao,
        motivo: 'pago no SISGP pela tesouraria: mais de uma saída no extrato — conciliar pela tela do extrato' });
    }
    return undefined;
  };
  const naoCriar = new Set<string>();
  for (const item of plano.criar) {
    const pg = item.pagoSisgp;
    if (!pg || !item.banco || item.banco === CONTA_DINHEIRO_SISGP) continue;
    const par = casar({ numeroTitulo: item.numeroTitulo, descricao: item.descricao, empresa: item.empresa, conta: item.banco, pagamento: pg.dataPagamento, valores: [item.valor, pg.valorBaixa], despesaId: item.id });
    if (par === 'conciliada') naoCriar.add(item.id);
    else if (par) {
      item.par = par;
      if (par.bancoSaida && par.bancoSaida !== item.banco) { item.sisgp = { ...item.sisgp, contaPagamento: item.banco }; item.banco = par.bancoSaida; }
    }
  }
  if (naoCriar.size) plano.criar = plano.criar.filter(i => !naoCriar.has(i.id));
  for (const g of plano.pagar) {
    const par = casar({ numeroTitulo: g.numeroTitulo, descricao: String(g.dadosAtuais.item ?? ''), empresa: String(g.dadosAtuais.empresaNome ?? ''), conta: g.banco, pagamento: g.dataPagamento, valores: [g.valorBaixa, Number(g.dadosAtuais.valor) || 0], despesaId: g.id });
    if (par && par !== 'conciliada') g.par = par;
  }
  // Já criados e aguardando o extrato (sem conciliação, de outra rodada): casam quando a saída entra no extrato.
  for (const g of plano.corrigirBaixa) {
    // Baixa corrigida (nova data e valor): casa com a saída do extrato pela baixa nova, como o pagamento da tesouraria.
    const par = casar({ numeroTitulo: g.numeroTitulo, descricao: String(g.dadosAtuais.item ?? ''), empresa: String(g.dadosAtuais.empresaNome ?? ''), conta: g.banco, pagamento: g.dataPagamento, valores: [g.valorBaixa], despesaId: g.id });
    if (par && par !== 'conciliada') g.par = par;
  }
  const jaNoPlano = new Set([...plano.criar.map(i => i.id), ...plano.atualizar.map(a => a.id), ...plano.pagar.map(g => g.id), ...plano.corrigirBaixa.map(g => g.id), ...plano.cancelar.map(c => c.id),
    ...plano.desfazerPagamento.map(d => d.id), ...plano.restaurar.map(x => x.id)]);
  for (const m of ctx.movimentos) {
    const d = ((m as any).dados ?? m) as Record<string, any>;
    const id = String(m.id ?? '');
    if (String(d.origem ?? '') !== 'sisgp' || jaNoPlano.has(id) || d.status === 'conciliado' || d.conciliadoCom || !d.dataPagamento || !d.banco || d.banco === CONTA_DINHEIRO_SISGP) continue;
    const pagamento = String(d.dataPagamento).slice(0, 10);
    const valor = Number(d.valor) || 0;
    const par = casar({ numeroTitulo: String(d.sisgp?.numeroTitulo ?? ''), descricao: String(d.item ?? ''), empresa: String(d.empresaNome ?? ''), conta: String(d.banco), pagamento,
      valores: [valor, Number(d.valorOriginal) || 0].filter(v => v > 0), despesaId: id });
    if (par && par !== 'conciliada') {
      // Mesma rodada com descrição nova: vai junto na gravação do par (uma escrita só, com a versão conferida).
      const k = plano.atualizarDescricao.findIndex(x => x.id === id);
      const desc = k >= 0 ? plano.atualizarDescricao.splice(k, 1)[0]! : undefined;
      plano.pares.push({ id, versao: String(m.updated_at ?? ''), dadosAtuais: d, par: { ...par, pagamento }, ...(desc ? { descricao: desc.descricao, codigoFornecedor: desc.codigoFornecedor } : {}) });
    }
  }
}

export function dadosDoItemSisgp(item: ItemSisgp, agora: string, lote?: string): Record<string, unknown> {
  const pago = item.pagoDinheiro;
  // Tesouraria (pagoSisgp): já criado pago, aguardando extrato (não conciliado). Guarda o valor anterior para desfazer.
  const pagoSisg = item.pagoSisgp;
  return {
    id: item.id, classificacao: item.classificacao, planoContas: item.plano, item: item.descricao, centroCusto: '', competencia: item.competencia,
    dataVencimento: item.vencimento, dataLancamento: item.sisgp.dataLancamento || item.vencimento,
    dataPagamento: pago ? pago.dataPagamento : pagoSisg ? pagoSisg.dataPagamento : '', valor: pago ? pago.valorBaixa : pagoSisg ? pagoSisg.valorBaixa : item.valor,
    banco: pago ? CONTA_DINHEIRO_SISGP : item.banco, filial: item.filial, empresaNome: item.empresa,
    status: pago ? 'conciliado' : 'pendente', origem: 'sisgp', formaPagamento: pago ? 'Dinheiro' : '',
    // Caixa Dinheiro não tem extrato: a baixa entra conciliada com o próprio caixa (mesmo padrão do IXC).
    ...(pago ? {
      conciliacaoManual: true, conciliadoCom: conciliadoCaixaSisgp(item.numeroTitulo), conciliadoPor: 'SISGP',
      conciliadoEm: `${pago.dataPagamento || agora.slice(0, 10)}T12:00:00.000Z`,
      valorOriginal: pago.valorOriginal, baixaSisgpUsuario: pago.usuario,
    } : {}),
    sisgp: pagoSisg
      ? { ...item.sisgp, pagoPelaSincronizacao: { em: agora, dataPagamento: pagoSisg.dataPagamento, valorBaixa: pagoSisg.valorBaixa, valorAnterior: item.valor, usuario: pagoSisg.usuario } }
      : item.sisgp,
    ...(item.par && pagoSisg ? camposDespesaParSisgp(item.par, agora, pagoSisg.dataPagamento) : {}),
    ...(lote ? { lote } : {}), alteradoPor: 'SISGP', alteradoEm: agora,
  };
}

/** dados.sisgp coerente com uma nova descrição: código do fornecedor e chave do título sempre; fornecedor,
 *  chaveFornecedor e chaveEscolha só quando o lançamento já os tem. O resto (plano, banco, escolhas do analista) fica. */
export function sisgpComDescricao(sisgpAtual: Record<string, any> | undefined, descricao: string, codigo: string = codigoFornecedor(descricao)): Record<string, any> {
  const sg: Record<string, any> = { ...(sisgpAtual ?? {}), codigoFornecedor: codigo, chaveTitulo: chaveDoTitulo(descricao) };
  if ('fornecedor' in sg) sg.fornecedor = textoDoFornecedor(descricao);
  if ('chaveFornecedor' in sg && codigo) sg.chaveFornecedor = codigo;
  if ('chaveEscolha' in sg) sg.chaveEscolha = chaveEscolha(codigo, descricao);
  return sg;
}
/** A descrição do SISGP (não vazia) difere do item do lançamento (espaços e quebras de linha não contam). */
export const descricaoMudou = (dadosAtuais: Record<string, any>, descricao: string | undefined): boolean =>
  !!descricaoSisgp(descricao) && descricaoSisgp(dadosAtuais.item) !== descricaoSisgp(descricao);

/** Vínculo da baixa pelo caixa SISGP (o Dinheiro não tem extrato): "SISGP-CAIXA-<número do título>". */
export const conciliadoCaixaSisgp = (numeroTitulo: string): string => `SISGP-CAIXA-${numeroTitulo}`;
/** Lançamento conciliado pela importação SISGP no caixa Dinheiro (não é conciliação do analista nem do extrato). */
export function ehCaixaSisgp(d: Record<string, any>): boolean {
  return d.status === 'conciliado' && d.conciliadoPor === 'SISGP' && String(d.conciliadoCom ?? '') === conciliadoCaixaSisgp(String(d.sisgp?.numeroTitulo ?? ''));
}

/** Planilha da RA (modelo antigo): linha que já está programada no SISGP (mesma empresa, valor igual ao centavo,
 *  vencimento até 5 dias de diferença e mesmo código de fornecedor no início da descrição). Só a partir do início. */
/** Mesmo título: mesma empresa, mesmo código do fornecedor, valor igual ao centavo e vencimento até 5 dias de diferença.
 *  Regra única: "já programado" (planilha de modelo antigo) e "possível duplicado" (antes de criar) usam esta função. */
const diasDe = (iso: string) => Date.parse(`${iso}T12:00:00Z`) / 86400000;
export const casaTituloDeLancamento = (t: { empresa: string; vencimento: string; valor: number; codigo: string },
  p: { empresa: string; vencimento: string; valor: number; codigoFornecedor: string }): boolean =>
  !!t.codigo && p.empresa === t.empresa && p.codigoFornecedor === t.codigo && Math.round(p.valor * 100) === Math.round(t.valor * 100)
  && Math.abs(diasDe(p.vencimento) - diasDe(t.vencimento)) <= 5;
export function marcaJaProgramadoSisgp(linhas: { empresa: string; vencimento: string; valor: number; item: string }[],
  programados: { empresa: string; vencimento: string; valor: number; codigoFornecedor: string }[], inicio: string = INICIO_SISGP_PADRAO): boolean[] {
  return linhas.map(l => {
    if (!l.vencimento || l.vencimento < inicio) return false;
    const codigo = codigoFornecedor(descricaoSisgp(l.item));
    return programados.some(p => casaTituloDeLancamento({ empresa: l.empresa, vencimento: l.vencimento, valor: l.valor, codigo }, p));
  });
}
