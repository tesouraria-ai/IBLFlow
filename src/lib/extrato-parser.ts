'use client';

import { detectarFilial, mapFiliais } from './classificador';
import { ehExtratoMercadoPago, resultadoMercadoPago } from './extrato-mercado-pago';
import { ehExtratoModobank, lerExtratoModobank } from './extrato-modobank';
import { lerValorNumero } from './valor-numero';
import { decodificarBytesExtrato } from './texto-extrato';
import { empresaDoContexto } from './utils';

export interface ExtratoParseResult {
  rows: Record<string, string>[];
  contaNumero?: string;
  conta?: string;
  banco?: string;
  filial?: string;
  empresa?: string;
  texto?: string;
  /** "Data da operação" do extrato (dia em que foi gerado), AAAA-MM-DD; base da data de corte. */
  dataOperacao?: string;
  /** Saldo da linha "SALDO ANTERIOR" (saldo inicial do período do extrato), quando houver. */
  saldoAnterior?: number;
  /** Agência lida do cabeçalho ("Agência: 1234" ou "CC: 1234 12345-6"), só para conferência (o cadastro não guarda agência). */
  agencia?: string;
  /** Conferência do saldo (só extratos com layout próprio, como o do Mercado Pago): saldo inicial + entradas + saídas = final. */
  conferencia?: {
    saldoInicial?: number; entradas?: number; saidas?: number; saldoFinal?: number; diferenca?: number; ok: boolean;
    /** Operações lidas e as somas delas; diferença das entradas e das saídas lidas em relação ao cabeçalho. */
    lidas?: { quantidade: number; entradas: number; saidas: number }; diferencaEntradas?: number; diferencaSaidas?: number;
  };
  /** Avisos da leitura que não bloqueiam (valor fora do padrão): aparecem na prévia para conferência. */
  avisos?: string[];
  /** Operações cuja descrição precisa de conferência (bloco com 0 ou 2+ âncoras; regra de reserva). */
  conferirDescricao?: { dcto: string; data: string; lancamento: string }[];
}

/** Agência do cabeçalho do extrato: "Agência: 1234", "Agência | Conta" seguido de "1234 | 12345-6" ou "CC: 1234 12345-6". */
export function agenciaDoTexto(texto?: string): string | undefined {
  const t = String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  const m = t.match(/AGENCIA\s*[:\-]?\s*(\d{3,5})\b/) ?? t.match(/CC:\s*(\d{3,5})\s+\d{3,8}-\d/) ?? t.match(/(?:^|\n)\s*(\d{3,5})\s*\|\s*\d{3,8}-\d/);
  return m ? m[1]!.replace(/^0+(?=\d)/, '') : undefined;
}

/** "Data da operação: 04/11/2026" (cabeçalho do extrato) → 2026-11-04. */
export function dataOperacaoDoTexto(texto?: string): string | undefined {
  const t = String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  const m = t.match(/DATA DA OPERACAO\s*[:\-]?\s*(\d{2})[\/-](\d{2})[\/-](\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : undefined;
}

// Extratos do Bradesco em CSV costumam vir em Latin-1/Windows-1252 (Excel BR), não em UTF-8.
// Lendo como UTF-8 direto, caracteres acentuados (ç, ã, é...) viram "�" e quebram a
// detecção do cabeçalho e as descrições. Decodifica como UTF-8 primeiro; se aparecerem
// caracteres de substituição (sinal de arquivo não-UTF-8), redecodifica como Windows-1252.
export async function lerTextoDeArquivo(file: File): Promise<string> {
  // UTF-8 (com ou sem BOM), Windows-1252 se não for UTF-8 válido, acentos corrigidos (texto-extrato.ts).
  return decodificarBytesExtrato(new Uint8Array(await file.arrayBuffer()));
}

function normalizarData(value: string): string {
  const v = String(value ?? '').trim();
  const br = v.match(/^(\d{2})[\/-](\d{2})[\/-](\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  const iso = v.match(/^(\d{4})[\/-](\d{2})[\/-](\d{2})/);
  return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : v;
}

// O extrato traz a conta com zeros à esquerda (ex.: 0014455-0), mas o mapa usa 14455-0.
function normalizarConta(conta: string): string {
  const [numero, digito] = conta.split('-');
  return `${numero.replace(/^0+(?=\d)/, '')}-${digito}`;
}

function detectarConta(texto: string): string | undefined {
  // Busca padrões de conta bancária: XXXXX-X ou CC: XXXXX XXXXXX-X
  const encontrados = (texto.match(/\b\d{3,8}-\d\b/g) ?? []).map(normalizarConta);
  const contaComCC = texto.match(/CC:\s*\d{3,8}\s+(\d{3,8}-\d)/);
  if (contaComCC) return normalizarConta(contaComCC[1]);
  return encontrados.find(conta => Boolean(mapFiliais[conta])) ?? encontrados[0];
}

function metadata(conta: string | undefined): Pick<ExtratoParseResult, 'contaNumero' | 'conta' | 'banco' | 'filial' | 'empresa'> {
  if (!conta) return {};
  const [filial, banco] = detectarFilial(conta);
  return { contaNumero: conta, conta: banco, banco, filial: `Filial - ${filial}`, empresa: empresaDoContexto(filial, banco) };
}

function semAcentos(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
}

function ehFimExtrato(value: string): boolean {
  const texto = semAcentos(value).replace(/\s+/g, ' ').trim();
  return /\bLANCAMENTOS FUTUROS\b/.test(texto) || /^TOTAL\b/.test(texto);
}

function ehCabecalho(value: string): boolean {
  const texto = semAcentos(value).toUpperCase().replace(/\s+/g, ' ').trim();
  // Cabeçalhos típicos de extrato bancário
  return /^DATA\b.*\b(LANCAMENTO|HISTORICO|DESCRICAO)/.test(texto) ||
         /\b(CREDITO|DEBITO).*\bSALDO\b/.test(texto) ||
         /^DCTO\.?\s+(CREDITO|DEBITO)/.test(texto) ||
         // Padrões adicionais
         /^(DATA|VENCIMENTO|CLASSIFICACAO|PLANO)\b/i.test(texto) && /\b(VALOR|BANCO|FILIAL)\b/i.test(texto);
}

function ehLinhaVazia(value: string): boolean {
  return value.trim().length === 0;
}

function limitarAntesDoFim<T>(items: T[], textoItem: (item: T) => string): T[] {
  const indice = items.findIndex(item => ehFimExtrato(textoItem(item)));
  return indice >= 0 ? items.slice(0, indice) : items;
}

function registrosCsv(text: string, sep: string): string[][] {
  const registros: string[][] = [];
  let registro: string[] = [];
  let campo = '';
  let aspas = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (aspas && text[i + 1] === '"') { campo += '"'; i++; }
      else aspas = !aspas;
    } else if (char === sep && !aspas) {
      registro.push(campo.trim()); campo = '';
    } else if ((char === '\n' || char === '\r') && !aspas) {
      // Pula \n se vier após \r (CRLF), mas processa \r sozinho (CR)
      const ehCRLF = char === '\r' && text[i + 1] === '\n';
      if (ehCRLF) i++;
      registro.push(campo.trim()); campo = '';
      if (registro.some(v => v !== '')) registros.push(registro);
      registro = [];
    } else campo += char;
  }
  registro.push(campo.trim());
  if (registro.some(v => v !== '')) registros.push(registro);
  return registros;
}

export function parseCsvText(text: string): ExtratoParseResult {
  // Layout próprio (MODOBANK, cabeçalho exato): só ele muda; os demais seguem o leitor genérico abaixo.
  if (ehExtratoModobank(text)) return lerExtratoModobank(text);
  // Usa as primeiras linhas não vazias (a 1ª linha costuma vir em branco neste layout do Bradesco).
  const primeirasLinhas = text.split(/\r?\n/).slice(0, 5).join('\n');
  const sep = primeirasLinhas.includes(';') ? ';' : ',';
  const registros = registrosCsv(text, sep);
  if (registros.length < 2) return { rows: [] };
  
  // Encontra a linha de cabeçalho real (contém "Data" e "Lançamento" ou "Lancamento")
  let headerIdx = 0;
  for (let i = 0; i < Math.min(5, registros.length); i++) {
    const linha = semAcentos(registros[i].join(' ')).toLowerCase();
    if (linha.includes('data') && linha.includes('lancamento')) {
      headerIdx = i;
      break;
    }
  }
  
  const headers = registros[headerIdx].map(h => h.trim().replace(/^"|"$/g, ''));
  const dados = limitarAntesDoFim(registros.slice(headerIdx + 1), registro => registro.join(' '));
  
  // Índices das colunas (tolerante a variações)
  const idxData = headers.findIndex(h => /^data$/i.test(h.trim()));
  const idxLancamento = headers.findIndex(h => /lan.*amento/i.test(h.trim()));
  const idxCredito = headers.findIndex(h => /cr.*dito/i.test(h.trim()));
  const idxDebito = headers.findIndex(h => /d.*bito/i.test(h.trim()));
  const idxSaldo = headers.findIndex(h => /saldo/i.test(h.trim()));
  const idxDcto = headers.findIndex(h => /^(dcto|docto|doc|documento)\b/i.test(semAcentos(h.trim())));
  
  const rows: Record<string, string>[] = [];
  let saldoAnterior: number | undefined;
  for (const values of dados) {
    const lancamento = values[idxLancamento] ?? '';
    if (lancamento && /^saldo\s+anterior$/i.test(lancamento.trim())) {
      if (idxSaldo >= 0 && String(values[idxSaldo] ?? '').trim()) saldoAnterior = valorExtrato(values[idxSaldo]);
      continue;
    }
    if (!lancamento) continue;
    
    const credito = valorExtrato(values[idxCredito] ?? '');
    const debito = valorExtrato(values[idxDebito] ?? '');
    if (credito === 0 && debito === 0) continue;
    
    const valor = credito || debito;
    const fluxo = credito > 0 ? 'ENTRADA' : 'SAÍDA';
    const data = normalizarData(values[idxData] ?? '');
    
    const saldo = idxSaldo >= 0 && String(values[idxSaldo] ?? '').trim() ? String(valorExtrato(values[idxSaldo])) : '';
    const documento = idxDcto >= 0 ? String(values[idxDcto] ?? '').trim() : '';
    rows.push({
      dataLancamento: data,
      item: lancamento.trim(),
      valor: String(Math.abs(valor)),
      fluxo,
      ...(saldo ? { saldo } : {}),
      ...(documento ? { documento } : {}),
    });
  }
  
  const conta = detectarConta(text);
  const agencia = agenciaDoTexto(text);
  return { rows, ...metadata(conta), texto: text, dataOperacao: dataOperacaoDoTexto(text), ...(saldoAnterior !== undefined ? { saldoAnterior } : {}), ...(agencia ? { agencia } : {}) };
}

/** Pedaço de texto do PDF com a posição horizontal (início e largura), para saber em que coluna está. */
export type ItemPdf = { x: number; largura: number; texto: string };
/** `pagina`: número da página do PDF (o y recomeça a cada página). */
export interface LinhaPdf { y: number; texto: string; itens?: ItemPdf[]; pagina?: number }

function agruparLinhas(items: any[], pagina?: number): LinhaPdf[] {
  const grupos: { y: number; textos: ItemPdf[] }[] = [];
  for (const item of items) {
    const texto = String(item?.str ?? '').trim();
    if (!texto) continue;
    const y = Math.round(Number(item?.transform?.[5] ?? 0));
    let grupo = grupos.find(g => Math.abs(g.y - y) <= 2);
    if (!grupo) { grupo = { y, textos: [] }; grupos.push(grupo); }
    grupo.textos.push({ x: Number(item?.transform?.[4] ?? 0), largura: Number(item?.width ?? 0) || 0, texto });
  }
  return grupos.sort((a, b) => b.y - a.y).map(g => {
    const itens = g.textos.sort((a, b) => a.x - b.x);
    return { y: g.y, texto: itens.map(item => item.texto).join(' '), itens, ...(pagina !== undefined ? { pagina } : {}) };
  });
}

/** Centro horizontal das colunas Crédito e Débito, pelo cabeçalho da tabela. Sem as duas: null. */
function colunasDoCabecalho(linha: LinhaPdf): { credito: number; debito: number } | null {
  const centro = (i: ItemPdf) => i.x + i.largura / 2;
  const achar = (re: RegExp) => (linha.itens ?? []).find(i => re.test(semAcentos(i.texto)));
  const c = achar(/\bCREDITO\b/); const d = achar(/\bDEBITO\b/);
  return c && d && c !== d ? { credito: centro(c), debito: centro(d) } : null;
}

/** Posição (início) da coluna Dcto. no cabeçalho da tabela; sem ela: null. */
function colunaDctoDoCabecalho(linha: LinhaPdf): number | null {
  const d = (linha.itens ?? []).find(i => /^DCTO\.?$|^DOCTO\.?$/.test(semAcentos(i.texto).trim()));
  return d ? d.x : null;
}

/** Número do documento (coluna Dcto.) da operação: o número inteiro (sem vírgula) que começa perto da coluna. */
function documentoPelaColuna(operacao: LinhaPdf[], xDcto: number | null): string {
  if (xDcto === null) return '';
  const item = operacao.flatMap(l => l.itens ?? []).find(i => /^\d{1,12}$/.test(i.texto.trim()) && Math.abs(i.x - xDcto) <= 25);
  return item ? item.texto.trim() : '';
}

/** Sentido do valor pela coluna em que ele está (mais perto do centro de Crédito ou de Débito). Sem posição: null. */
function sentidoPelaColuna(operacao: LinhaPdf[], token: string, colunas: { credito: number; debito: number } | null): 'entrada' | 'saida' | null {
  if (!colunas) return null;
  const alvo = token.replace(/[^\d,.]/g, '');
  if (!alvo) return null;
  const itens = operacao.flatMap(l => l.itens ?? []).filter(i => /\d,\d/.test(i.texto));
  // O pedaço que é exatamente o valor do movimento (o saldo corrente vem depois); senão, o primeiro que o contém.
  const item = itens.find(i => i.texto.replace(/[^\d,.]/g, '') === alvo) ?? itens.find(i => i.texto.replace(/[^\d,.]/g, '').includes(alvo));
  if (!item) return null;
  const meio = item.x + item.largura / 2;
  return Math.abs(meio - colunas.credito) <= Math.abs(meio - colunas.debito) ? 'entrada' : 'saida';
}

// Medido no PDF: linhas da mesma operação ficam ~4,4 pt uma da outra (às vezes ~9 pt); entre operações há ~10 pt.
const ESPACO_ENTRE_LINHAS_DA_OPERACAO = 9.5;

// Cabeçalhos que se repetem no topo de cada página (título, conta, totais).
function ehRuidoDePagina(value: string): boolean {
  const texto = semAcentos(value).replace(/\s+/g, ' ').trim();
  return /^EXTRATO\b|IBL -|CNPJ|NOME DO USUARIO|DATA DA OPERACAO|AGENCIA \| CONTA|TOTAL DISPONIVEL|EXTRATO DE|^\d{5} \| \d+-\d/.test(texto);
}

export function linhasPdfParaRows(linhas: LinhaPdf[], resumo: { saldoAnterior?: number } = {}): Record<string, string>[] {
  const rows: Record<string, string>[] = [];
  const dataRegex = /(\d{2}[\/-]\d{2}[\/-]\d{4}|\d{4}[\/-]\d{2}[\/-]\d{2})/;
  const dinheiroRegex = /(?:[-(]\s*)?(?:R\$\s*)?(?:\d{1,3}(?:\.\d{3})*,\d{1,2}|\d+[.,]\d{1,2})\)?/g;

  // Só processa o que vem depois do cabeçalho da tabela, ignorando cabeçalhos repetidos em cada página.
  const linhasTabela: LinhaPdf[] = [];
  let dentroTabela = false;
  // Posição das colunas Crédito e Débito (do cabeçalho da tabela): decide o sentido de cada valor.
  let colunas: { credito: number; debito: number } | null = null;
  let xDcto: number | null = null;
  for (const linha of limitarAntesDoFim(linhas, l => l.texto)) {
    if (ehCabecalho(linha.texto)) { dentroTabela = true; colunas = colunasDoCabecalho(linha) ?? colunas; xDcto = colunaDctoDoCabecalho(linha) ?? xDcto; continue; }
    if (!dentroTabela || ehLinhaVazia(linha.texto) || ehRuidoDePagina(linha.texto)) continue;
    linhasTabela.push(linha);
  }

  // Agrupa as linhas em operações pelo espaçamento vertical (a data e o valor ficam no meio da descrição). Dentro da
  // mesma página vale só o espaçamento. Na troca de página o y recomeça, então o espaçamento não diz nada: a operação em
  // andamento continua se ainda não tem valor (ex.: "PIX QR CODE DINAMIC" no pé da página N e "REM: … 10/11" com Dcto,
  // valor e saldo no topo da N+1) ou se a linha nova não tem data nem valor (continuação da descrição). Duas
  // operações completas, uma em cada página, ficam separadas.
  const temValor = (texto: string) => (texto.match(dinheiroRegex) ?? []).length > 0;
  const temData = (texto: string) => dataRegex.test(texto);
  const operacoes: LinhaPdf[][] = [];
  let atual: LinhaPdf[] = [];
  let yAnterior: number | null = null;
  let paginaAnterior: number | undefined;
  for (const linha of linhasTabela) {
    const trocouPagina = paginaAnterior !== undefined && linha.pagina !== undefined && linha.pagina !== paginaAnterior;
    let fechar = false;
    if (atual.length && yAnterior !== null) {
      if (trocouPagina) {
        const atualSemValor = !temValor(atual.map(l => l.texto).join(' '));
        const linhaContinuacao = !temData(linha.texto) && !temValor(linha.texto);
        fechar = !(atualSemValor || linhaContinuacao);
      } else {
        fechar = Math.abs(yAnterior - linha.y) > ESPACO_ENTRE_LINHAS_DA_OPERACAO;
      }
    }
    if (fechar) {
      operacoes.push(atual);
      atual = [];
    }
    atual.push(linha);
    yAnterior = linha.y;
    paginaAnterior = linha.pagina ?? paginaAnterior;
  }
  if (atual.length) operacoes.push(atual);

  // O extrato mostra a data só na primeira operação do dia: as demais herdam a última data lida.
  let dataAtual = '';
  for (const operacao of operacoes) {
    const bloco = operacao.map(l => l.texto).join(' ');
    const dataEncontrada = bloco.match(dataRegex);
    if (dataEncontrada) dataAtual = normalizarData(dataEncontrada[1]);
    const valores = bloco.match(dinheiroRegex) ?? [];
    // Linhas de saldo (SALDO ANTERIOR) e blocos sem valor não são movimentos.
    if (/\bSALDO ANTERIOR\b/.test(semAcentos(bloco))) { if (valores.length) resumo.saldoAnterior = valorExtrato(valores[valores.length - 1]); continue; }
    if (!dataAtual || !valores.length) continue;
    // Número da coluna Dcto. (pela posição): vai no campo DCTO e sai da descrição.
    const documento = documentoPelaColuna(operacao, xDcto);
    const semDocumento = documento ? bloco.replace(new RegExp(`(^|\\s)${documento}(?=\\s|$)`), ' ') : bloco;
    const historico = semDocumento.replace(dataRegex, ' ').replace(dinheiroRegex, ' ').replace(/\s+/g, ' ').trim();
    // Primeiro valor da linha é o movimento; o último costuma ser o saldo corrente.
    const token = valores[0] ?? '0';
    // Sentido: a coluna do valor (Crédito = entrada, Débito = saída). Sem a posição das colunas: só o sinal "-"/"( )" do
    // valor ou o texto SAÍDA explícito. Nunca pela palavra DÉBITO na descrição ("CIELO VDA DEBITO MASTER" é venda = entrada).
    const pelaColuna = sentidoPelaColuna(operacao, token, colunas);
    const saida = pelaColuna ? pelaColuna === 'saida' : /^\s*[-(]/.test(token) || /\bSA[IÍ]DA\b/i.test(bloco);
    const valor = token.replace(/[^\d,.]/g, '');
    // Segundo valor (quando há): saldo corrente depois da operação.
    const saldo = valores.length >= 2 ? String(valorExtrato(valores[valores.length - 1])) : '';
    rows.push({ DATA: dataAtual, LANCAMENTO: historico || bloco, VALOR: saida ? `-${valor}` : valor, FLUXO: saida ? 'SAÍDA' : 'ENTRADA', ...(saldo ? { SALDO: saldo } : {}), ...(documento ? { DCTO: documento } : {}) });
  }
  return rows;
}

export async function parsePdfFile(file: File): Promise<ExtratoParseResult> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const workerUrl = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({ data: buffer, useWorkerFetch: false, isEvalSupported: false } as any);
  const pdf = await loadingTask.promise;
  const linhas: LinhaPdf[] = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    linhas.push(...agruparLinhas(content.items, pageNumber));
  }
  return resultadoDasLinhasPdf(linhas);
}

/** Resultado do extrato a partir das linhas já lidas do PDF (com a página de cada uma): conta, lançamentos, data da
 *  operação e saldo anterior. Parte pura de parsePdfFile. */
export function resultadoDasLinhasPdf(linhas: LinhaPdf[]): ExtratoParseResult {
  // Layout próprio (Mercado Pago, conta Vendas Online): só ele muda; os demais seguem o leitor genérico.
  if (ehExtratoMercadoPago(linhas)) return resultadoMercadoPago(linhas);
  const texto = linhas.map(l => l.texto).join('\n');
  const conta = detectarConta(texto);
  const resumo: { saldoAnterior?: number } = {};
  const rows = linhasPdfParaRows(linhas, resumo);
  const agencia = agenciaDoTexto(texto);
  return { rows, ...metadata(conta), texto, dataOperacao: dataOperacaoDoTexto(texto), ...(resumo.saldoAnterior !== undefined ? { saldoAnterior: resumo.saldoAnterior } : {}), ...(agencia ? { agencia } : {}) };
}

export function normalizarDataExtrato(value: string): string { return normalizarData(value); }

export function valorExtrato(value: string): number {
  // Sinal: "-", "(" ou a letra D (débito). O número é lido pela função única (valor-numero.ts).
  const negativo = /-|\(|D\b/i.test(value);
  const n = Math.abs(lerValorNumero(String(value ?? '').replace(/[^\d,.()\-−–]/g, '')) ?? 0);
  return negativo ? -n : n;
}
