export interface XlsxSheetData {
  nome: string;
  cabecalhos: string[];
  linhas: Record<string, unknown>[];
}

function texto(value: unknown): string {
  return String(value ?? '').trim();
}

function normalizar(value: unknown): string {
  return texto(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
}

function pontuacaoCabecalho(row: unknown[]): number {
  const textoLinha = row.map(normalizar).join(' | ');
  const marcadores = ['VENCIMENTO', 'DT VENCIMENTO', 'DATA DE VENCIMENTO', 'DESCRICAO', 'HISTORICO', 'FAVORECIDO', 'VALOR', 'CLASSIFICACAO', 'PLANO', 'FORMA DE PAGAMENTO', 'BANCO', 'FILIAL', 'EMPRESA', 'RAZAO SOCIAL', 'CENTRO DE CUSTO', 'DATA DE PAGAMENTO', 'DT PAGAMENTO'];
  return marcadores.reduce((total, marcador) => total + (textoLinha.includes(marcador) ? 1 : 0), 0);
}

function colunaParaNumero(ref: string): number {
  let n = 0;
  for (const c of ref.toUpperCase()) n = n * 26 + c.charCodeAt(0) - 64;
  return n - 1;
}

// ---------- Leitura do arquivo (.xlsx = ZIP com XML) ----------
// Aceita qualquer .xlsx padrão (Excel, openpyxl, LibreOffice, Google): o diretório central do ZIP (também com dados
// depois de cada arquivo, como o Excel grava), os nomes locais dos elementos (qualquer prefixo de namespace), a ordem dos
// atributos, o caminho da aba pelos relacionamentos (Target relativo ou absoluto), textos em sharedStrings e inlineStr.

export interface OpcoesLeitura {
  /** Números (<v>) como texto, sem converter (planilhas do IXC: o id do plano ou da conta vira "10", não 10). */
  numerosComoTexto?: boolean;
  /** Colunas obrigatórias do cabeçalho (comparação normalizada). Com elas, o cabeçalho é a PRIMEIRA linha que contém
   *  todas, sem a pontuação de palavras (planilhas com exemplos de descrição não se confundem com o cabeçalho). */
  cabecalho?: string[];
}

type EntradaZip = { nome: string; metodo: number; compactado: number; offsetLocal: number };

const filhos = (el: Element, nome: string): Element[] => Array.from(el.children).filter(c => (c.localName ?? c.nodeName.split(':').pop()) === nome);
const todos = (raiz: Document | Element, nome: string): Element[] => Array.from(raiz.getElementsByTagNameNS('*', nome));
const nomeLocal = (el: Element) => el.localName ?? el.nodeName.split(':').pop() ?? '';
/** Atributo pelo nome local, qualquer prefixo (r:id, rel:id, id). */
function atributo(el: Element, nome: string): string {
  for (const a of Array.from(el.attributes)) { if ((a.localName ?? a.name.split(':').pop()) === nome) return a.value; }
  return '';
}
/** Texto de um elemento, sem os trechos de leitura fonética (rPh). */
function textoDeT(el: Element): string {
  return todos(el, 't').filter(t => { let p: Element | null = t.parentElement; while (p) { if (nomeLocal(p) === 'rPh') return false; p = p.parentElement; } return true; })
    .map(t => t.textContent ?? '').join('');
}

function diretorioZip(bytes: Uint8Array, view: DataView): EntradaZip[] {
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) { if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; } }
  if (eocd < 0) throw new Error('Arquivo Excel inválido: diretório do ZIP não encontrado.');
  const total = view.getUint16(eocd + 10, true);
  let off = view.getUint32(eocd + 16, true);
  const entradas: EntradaZip[] = [];
  for (let n = 0; n < total && off + 46 <= bytes.length; n++) {
    if (view.getUint32(off, true) !== 0x02014b50) break;
    const metodo = view.getUint16(off + 10, true);
    const compactado = view.getUint32(off + 20, true);
    const nomeLen = view.getUint16(off + 28, true);
    const extraLen = view.getUint16(off + 30, true);
    const comentarioLen = view.getUint16(off + 32, true);
    const offsetLocal = view.getUint32(off + 42, true);
    entradas.push({ nome: new TextDecoder().decode(bytes.slice(off + 46, off + 46 + nomeLen)).replace(/\\/g, '/'), metodo, compactado, offsetLocal });
    off += 46 + nomeLen + extraLen + comentarioLen;
  }
  return entradas;
}

async function conteudoZip(bytes: Uint8Array, view: DataView, e: EntradaZip): Promise<string> {
  const i = e.offsetLocal;
  if (view.getUint32(i, true) !== 0x04034b50) throw new Error(`Arquivo Excel inválido: cabeçalho de ${e.nome}.`);
  const inicio = i + 30 + view.getUint16(i + 26, true) + view.getUint16(i + 28, true);
  const dados = bytes.slice(inicio, inicio + e.compactado);
  if (e.metodo === 0) return new TextDecoder().decode(dados);
  if (e.metodo === 8) {
    const origem = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(dados); c.close(); } });
    const descompactador = new DecompressionStream('deflate-raw') as unknown as TransformStream<Uint8Array, Uint8Array>;
    return new TextDecoder().decode(await new Response(origem.pipeThrough(descompactador)).arrayBuffer());
  }
  throw new Error(`Compactação ${e.metodo} não suportada em ${e.nome}.`);
}

/** Caminho dentro do ZIP a partir de um Target (relativo à pasta base, ou absoluto com "/"). */
export function resolverCaminho(base: string, target: string): string {
  const cru = target.startsWith('/') ? target.slice(1) : `${base}${target}`;
  const partes: string[] = [];
  for (const p of cru.split('/')) { if (!p || p === '.') continue; if (p === '..') partes.pop(); else partes.push(p); }
  return partes.join('/');
}

function xmlDe(texto: string): Document {
  return new DOMParser().parseFromString(texto, 'application/xml');
}

function dataExcel(value: unknown): string {
  if (typeof value === 'number' && value > 20000 && value < 80000) {
    const data = new Date(Date.UTC(1899, 11, 30) + value * 86400000);
    return data.toISOString().slice(0, 10);
  }
  const s = texto(value);
  if (!s) return '';
  const br = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/);
  if (br) return `${br[3].length === 2 ? `20${br[3]}` : br[3]}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}`;
  return s.slice(0, 10);
}

export function encontrarColuna(linha: Record<string, unknown>, aliases: string[]): unknown {
  const mapa = new Map(Object.entries(linha).map(([k, v]) => [normalizar(k), v]));
  for (const alias of aliases) {
    const valor = mapa.get(normalizar(alias));
    if (valor !== undefined && valor !== '') return valor;
  }
  for (const alias of aliases) {
    const chave = normalizar(alias);
    const encontrada = Array.from(mapa.entries()).find(([nome, valor]) => valor !== undefined && valor !== '' && (nome.includes(chave) || chave.includes(nome)));
    if (encontrada) return encontrada[1];
  }
  return '';
}

export function valorDataExcel(value: unknown): string { return dataExcel(value); }
export function textoNormalizado(value: unknown): string { return normalizar(value); }

/** Monta as linhas de uma aba a partir do XML da planilha. Cada valor fica na coluna da referência da célula (A, B, C…);
 *  células sem referência ficam na coluna seguinte à anterior, para nunca deslocar campos. Guarda o número da linha do Excel em __LINHA. */
export function montarAba(nome: string, xml: Document, shared: string[], opcoes: OpcoesLeitura = {}): XlsxSheetData | null {
  const matriz: unknown[][] = [];
  const numerosLinha: number[] = [];
  for (const row of todos(xml, 'row')) {
    const valores: unknown[] = [];
    let coluna = -1;
    for (const cell of filhos(row, 'c')) {
      const letras = (cell.getAttribute('r') ?? '').match(/^[A-Z]+/i)?.[0] ?? '';
      coluna = letras ? colunaParaNumero(letras) : coluna + 1;
      valores[coluna] = valorCelula(cell, shared, opcoes);
    }
    matriz.push(valores);
    numerosLinha.push(Number(row.getAttribute('r')) || (numerosLinha.length ? numerosLinha[numerosLinha.length - 1] + 1 : 1));
  }
  const primeiraLinhaComConteudo = matriz.findIndex(row => row.some(v => texto(v)));
  let primeira: number;
  if (opcoes.cabecalho?.length) {
    // Cabeçalho pedido: a primeira linha com todas as colunas obrigatórias (sem pontuação).
    const exigidas = opcoes.cabecalho.map(normalizar);
    primeira = matriz.findIndex(row => { const celulas = new Set(row.map(normalizar)); return exigidas.every(c => celulas.has(c)); });
    if (primeira < 0) return null;
  } else {
    const candidatos = matriz.map((row, index) => ({ index, pontos: pontuacaoCabecalho(row) })).filter(item => item.pontos > 0);
    const melhorCabecalho = candidatos.sort((a, b) => b.pontos - a.pontos || a.index - b.index)[0];
    primeira = melhorCabecalho?.pontos >= 2 ? melhorCabecalho.index : primeiraLinhaComConteudo;
  }
  if (primeira < 0) return null;
  const cabecalhos = Array.from({ length: (matriz[primeira] ?? []).length }, (_, i) => texto(matriz[primeira][i]) || `Coluna ${i + 1}`);
  const linhas: Record<string, unknown>[] = [];
  for (let r = primeira + 1; r < matriz.length; r++) {
    const row = matriz[r];
    if (!row.some(v => texto(v))) continue;
    const registro: Record<string, unknown> = Object.fromEntries(cabecalhos.map((h, i) => [h, row[i] ?? '']));
    for (let i = 0; i < row.length; i++) registro[`__COLUNA_${i}`] = row[i] ?? '';
    registro.__LINHA = numerosLinha[r];
    linhas.push(registro);
  }
  return { nome, cabecalhos, linhas };
}

function valorCelula(cell: Element, shared: string[], opcoes: OpcoesLeitura): unknown {
  const tipo = cell.getAttribute('t') ?? '';
  const v = filhos(cell, 'v')[0]?.textContent ?? '';
  if (tipo === 'inlineStr') { const is = filhos(cell, 'is')[0]; return is ? textoDeT(is) : ''; }
  if (tipo === 's') return shared[Number(v)] ?? '';
  if (tipo === 'b') return v === '1';
  if (tipo === 'str' || tipo === 'e') return v;
  if (v === '') return '';
  if (opcoes.numerosComoTexto) return v;
  const num = Number(v);
  return Number.isFinite(num) ? num : v;
}

/** Lê o .xlsx: abas na ordem do arquivo, pelo nome da aba (workbook.xml) e o caminho pelo relacionamento. */
export async function lerXlsx(file: File, opcoes: OpcoesLeitura = {}): Promise<XlsxSheetData[]> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const entradas = diretorioZip(bytes, view);
  const porNome = new Map(entradas.map(e => [e.nome.replace(/^\/+/, ''), e]));
  const ler = async (caminho: string): Promise<string | null> => {
    const e = porNome.get(caminho) ?? entradas.find(x => x.nome.toLowerCase() === caminho.toLowerCase());
    return e ? conteudoZip(bytes, view, e) : null;
  };
  // Pasta do workbook: a do documento principal indicado em _rels/.rels (normalmente xl/workbook.xml).
  const rootRels = await ler('_rels/.rels');
  const principal = rootRels ? todos(xmlDe(rootRels), 'Relationship').find(r => /\/officeDocument$/.test(r.getAttribute('Type') ?? '')) : undefined;
  const caminhoWorkbook = principal ? resolverCaminho('', principal.getAttribute('Target') ?? '') : 'xl/workbook.xml';
  const workbookTexto = await ler(caminhoWorkbook);
  if (!workbookTexto) throw new Error('Arquivo Excel inválido: xl/workbook.xml não encontrado.');
  const pastaWorkbook = caminhoWorkbook.includes('/') ? caminhoWorkbook.slice(0, caminhoWorkbook.lastIndexOf('/') + 1) : '';
  const relsTexto = await ler(`${pastaWorkbook}_rels/${caminhoWorkbook.split('/').pop()}.rels`);
  const rels = new Map(relsTexto ? todos(xmlDe(relsTexto), 'Relationship').map(r => [r.getAttribute('Id') ?? '', resolverCaminho(pastaWorkbook, r.getAttribute('Target') ?? '')]) : []);
  const sharedTexto = await ler(rels.size ? (Array.from(rels.entries()).find(([, c]) => /sharedStrings\.xml$/.test(c))?.[1] ?? `${pastaWorkbook}sharedStrings.xml`) : `${pastaWorkbook}sharedStrings.xml`);
  const shared = sharedTexto ? todos(xmlDe(sharedTexto), 'si').map(si => textoDeT(si)) : [];
  const sheets: XlsxSheetData[] = [];
  for (const sheet of todos(xmlDe(workbookTexto), 'sheet')) {
    const nome = sheet.getAttribute('name') ?? 'Planilha';
    const caminho = rels.get(atributo(sheet, 'id'));
    if (!caminho) continue;
    const xml = await ler(caminho);
    if (!xml) continue;
    const aba = montarAba(nome, xmlDe(xml), shared, opcoes);
    if (aba) sheets.push(aba);
  }
  return sheets;
}
