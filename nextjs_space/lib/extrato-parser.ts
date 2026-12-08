'use client';

import { detectarFilial, mapFiliais } from './classificador';
import { empresaDoContexto } from './utils';

export interface ExtratoParseResult {
  rows: Record<string, string>[];
  contaNumero?: string;
  conta?: string;
  banco?: string;
  filial?: string;
  empresa?: string;
  texto?: string;
}

// Extratos do Bradesco em CSV costumam vir em Latin-1/Windows-1252 (Excel BR), não em UTF-8.
// Lendo como UTF-8 direto, caracteres acentuados (ç, ã, é...) viram "�" e quebram a
// detecção do cabeçalho e as descrições. Decodifica como UTF-8 primeiro; se aparecerem
// caracteres de substituição (sinal de arquivo não-UTF-8), redecodifica como Windows-1252.
export async function lerTextoDeArquivo(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const utf8 = new TextDecoder('utf-8').decode(buffer);
  if (!utf8.includes('\uFFFD')) return utf8;
  try {
    return new TextDecoder('windows-1252').decode(buffer);
  } catch {
    return utf8;
  }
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
  
  const rows: Record<string, string>[] = [];
  for (const values of dados) {
    const lancamento = values[idxLancamento] ?? '';
    if (!lancamento || /^saldo\s+anterior$/i.test(lancamento.trim())) continue;
    
    const credito = valorExtrato(values[idxCredito] ?? '');
    const debito = valorExtrato(values[idxDebito] ?? '');
    if (credito === 0 && debito === 0) continue;
    
    const valor = credito || debito;
    const fluxo = credito > 0 ? 'ENTRADA' : 'SAÍDA';
    const data = normalizarData(values[idxData] ?? '');
    
    rows.push({
      dataLancamento: data,
      item: lancamento.trim(),
      valor: String(Math.abs(valor)),
      fluxo
    });
  }
  
  const conta = detectarConta(text);
  return { rows, ...metadata(conta), texto: text };
}

interface LinhaPdf { y: number; texto: string }

function agruparLinhas(items: any[]): LinhaPdf[] {
  const grupos: { y: number; textos: { x: number; texto: string }[] }[] = [];
  for (const item of items) {
    const texto = String(item?.str ?? '').trim();
    if (!texto) continue;
    const y = Math.round(Number(item?.transform?.[5] ?? 0));
    let grupo = grupos.find(g => Math.abs(g.y - y) <= 2);
    if (!grupo) { grupo = { y, textos: [] }; grupos.push(grupo); }
    grupo.textos.push({ x: Number(item?.transform?.[4] ?? 0), texto });
  }
  return grupos.sort((a, b) => b.y - a.y).map(g => ({ y: g.y, texto: g.textos.sort((a, b) => a.x - b.x).map(item => item.texto).join(' ') }));
}

// Medido no PDF: linhas da mesma operação ficam ~4,4 pt uma da outra (às vezes ~9 pt); entre operações há ~10 pt.
const ESPACO_ENTRE_LINHAS_DA_OPERACAO = 9.5;

// Cabeçalhos que se repetem no topo de cada página (título, conta, totais).
function ehRuidoDePagina(value: string): boolean {
  const texto = semAcentos(value).replace(/\s+/g, ' ').trim();
  return /^EXTRATO\b|IBL -|CNPJ|NOME DO USUARIO|DATA DA OPERACAO|AGENCIA \| CONTA|TOTAL DISPONIVEL|EXTRATO DE|^\d{5} \| \d+-\d/.test(texto);
}

function linhasPdfParaRows(linhas: LinhaPdf[]): Record<string, string>[] {
  const rows: Record<string, string>[] = [];
  const dataRegex = /(\d{2}[\/-]\d{2}[\/-]\d{4}|\d{4}[\/-]\d{2}[\/-]\d{2})/;
  const dinheiroRegex = /(?:[-(]\s*)?(?:R\$\s*)?(?:\d{1,3}(?:\.\d{3})*,\d{1,2}|\d+[.,]\d{1,2})\)?/g;

  // Só processa o que vem depois do cabeçalho da tabela, ignorando cabeçalhos repetidos em cada página.
  const linhasTabela: LinhaPdf[] = [];
  let dentroTabela = false;
  for (const linha of limitarAntesDoFim(linhas, l => l.texto)) {
    if (ehCabecalho(linha.texto)) { dentroTabela = true; continue; }
    if (!dentroTabela || ehLinhaVazia(linha.texto) || ehRuidoDePagina(linha.texto)) continue;
    linhasTabela.push(linha);
  }

  // Agrupa as linhas em operações pelo espaçamento vertical (a data e o valor ficam no meio da descrição).
  const operacoes: LinhaPdf[][] = [];
  let atual: LinhaPdf[] = [];
  let yAnterior: number | null = null;
  for (const linha of linhasTabela) {
    if (yAnterior !== null && Math.abs(yAnterior - linha.y) > ESPACO_ENTRE_LINHAS_DA_OPERACAO && atual.length) {
      operacoes.push(atual);
      atual = [];
    }
    atual.push(linha);
    yAnterior = linha.y;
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
    if (!dataAtual || !valores.length || /\bSALDO ANTERIOR\b/.test(semAcentos(bloco))) continue;
    const historico = bloco.replace(dataRegex, ' ').replace(dinheiroRegex, ' ').replace(/\s+/g, ' ').trim();
    // Primeiro valor da linha é o movimento; o último costuma ser o saldo corrente.
    const token = valores[0] ?? '0';
    const saida = /^\s*[-(]/.test(token) || /\b(DEBITO|SA[IÍ]DA)\b/i.test(bloco);
    const valor = token.replace(/[^\d,.]/g, '');
    rows.push({ DATA: dataAtual, LANCAMENTO: historico || bloco, VALOR: saida ? `-${valor}` : valor, FLUXO: saida ? 'SAÍDA' : 'ENTRADA' });
  }
  return rows;
}

export async function parsePdfFile(file: File): Promise<ExtratoParseResult> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({ data: buffer, useWorkerFetch: false, isEvalSupported: false } as any);
  const pdf = await loadingTask.promise;
  const linhas: LinhaPdf[] = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    linhas.push(...agruparLinhas(content.items));
  }
  const texto = linhas.map(l => l.texto).join('\n');
  const conta = detectarConta(texto);
  return { rows: linhasPdfParaRows(linhas), ...metadata(conta), texto };
}

export function normalizarDataExtrato(value: string): string { return normalizarData(value); }

export function valorExtrato(value: string): number {
  const negativo = /-|\(|D\b/i.test(value);
  const limpo = String(value ?? '').replace(/[^\d,.-]/g, '');
  const convertido = limpo.includes(',') ? limpo.replace(/\./g, '').replace(',', '.') : limpo;
  const n = Number(convertido) || 0;
  return negativo ? -Math.abs(n) : Math.abs(n);
}
