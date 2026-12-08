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

function valorCelula(cell: Element, shared: string[]): unknown {
  const tipo = cell.getAttribute('t');
  const v = cell.querySelector('v')?.textContent ?? '';
  if (tipo === 'inlineStr') return cell.querySelector('is t')?.textContent ?? '';
  if (tipo === 's') return shared[Number(v)] ?? '';
  if (tipo === 'b') return v === '1';
  if (tipo === 'str') return cell.querySelector('v')?.textContent ?? '';
  if (v === '') return '';
  const num = Number(v);
  return Number.isFinite(num) ? num : v;
}

async function descompactar(buffer: ArrayBuffer, nome: string): Promise<string> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const alvo = new TextEncoder().encode(nome);
  for (let i = 0; i < bytes.length - alvo.length - 30; i++) {
    if (view.getUint32(i, true) !== 0x04034b50) continue;
    const flags = view.getUint16(i + 6, true);
    if (flags & 0x08) continue;
    const metodo = view.getUint16(i + 8, true);
    const comprimido = view.getUint32(i + 18, true);
    const nomeLen = view.getUint16(i + 26, true);
    const extraLen = view.getUint16(i + 28, true);
    const nomeBytes = bytes.slice(i + 30, i + 30 + nomeLen);
    if (nomeBytes.length !== alvo.length || nomeBytes.some((b, j) => b !== alvo[j])) continue;
    const inicio = i + 30 + nomeLen + extraLen;
    const conteudo = bytes.slice(inicio, inicio + comprimido);
    if (metodo === 0) return new TextDecoder().decode(conteudo);
    if (metodo === 8) return new TextDecoder().decode(await new Response(new Blob([conteudo]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  }
  throw new Error(`Não foi possível ler ${nome} no arquivo Excel.`);
}

async function nomesDoZip(buffer: ArrayBuffer): Promise<string[]> {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const nomes: string[] = [];
  for (let i = 0; i < bytes.length - 46; i++) {
    if (view.getUint32(i, true) !== 0x02014b50) continue;
    const nomeLen = view.getUint16(i + 28, true);
    const extraLen = view.getUint16(i + 30, true);
    const comentarioLen = view.getUint16(i + 32, true);
    const nome = new TextDecoder().decode(bytes.slice(i + 46, i + 46 + nomeLen));
    nomes.push(nome);
    i += 46 + nomeLen + extraLen + comentarioLen - 1;
  }
  return nomes;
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

export async function lerXlsx(file: File): Promise<XlsxSheetData[]> {
  const buffer = await file.arrayBuffer();
  const nomes = await nomesDoZip(buffer);
  const workbookXml = new DOMParser().parseFromString(await descompactar(buffer, 'xl/workbook.xml'), 'application/xml');
  const relXml = new DOMParser().parseFromString(await descompactar(buffer, 'xl/_rels/workbook.xml.rels'), 'application/xml');
  const rels = new Map(Array.from(relXml.querySelectorAll('Relationship')).map(r => [r.getAttribute('Id') ?? '', r.getAttribute('Target') ?? '']));
  let shared: string[] = [];
  if (nomes.includes('xl/sharedStrings.xml')) {
    const xml = new DOMParser().parseFromString(await descompactar(buffer, 'xl/sharedStrings.xml'), 'application/xml');
    shared = Array.from(xml.querySelectorAll('si')).map(si => Array.from(si.querySelectorAll('t')).map(t => t.textContent ?? '').join(''));
  }
  const sheets: XlsxSheetData[] = [];
  for (const sheet of Array.from(workbookXml.querySelectorAll('sheet'))) {
    const nome = sheet.getAttribute('name') ?? 'Planilha';
    const target = rels.get(sheet.getAttribute('{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id') ?? sheet.getAttribute('r:id') ?? '');
    if (!target) continue;
    const caminho = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    if (!nomes.includes(caminho)) continue;
    const xml = new DOMParser().parseFromString(await descompactar(buffer, caminho), 'application/xml');
    const matriz: unknown[][] = [];
    for (const row of Array.from(xml.querySelectorAll('sheetData row'))) {
      const valores: unknown[] = [];
      for (const cell of Array.from(row.querySelectorAll(':scope > c'))) {
        const ref = cell.getAttribute('r') ?? '';
        const letras = ref.match(/^[A-Z]+/i)?.[0] ?? '';
        valores[colunaParaNumero(letras)] = valorCelula(cell, shared);
      }
      matriz.push(valores);
    }
    const primeiraLinhaComConteudo = matriz.findIndex(row => row.some(v => texto(v)));
    const candidatos = matriz.map((row, index) => ({ index, pontos: pontuacaoCabecalho(row) })).filter(item => item.pontos > 0);
    const melhorCabecalho = candidatos.sort((a, b) => b.pontos - a.pontos || a.index - b.index)[0];
    const primeira = melhorCabecalho?.pontos >= 2 ? melhorCabecalho.index : primeiraLinhaComConteudo;
    if (primeira < 0) continue;
    const cabecalhos = (matriz[primeira] ?? []).map((v, i) => texto(v) || `Coluna ${i + 1}`);
    const linhas = matriz.slice(primeira + 1).filter(row => row.some(v => texto(v))).map(row => {
      const registro: Record<string, unknown> = Object.fromEntries(cabecalhos.map((h, i) => [h, row[i] ?? '']));
      row.forEach((value, i) => { registro[`__COLUNA_${i}`] = value ?? ''; });
      return registro;
    });
    sheets.push({ nome, cabecalhos, linhas });
  }
  return sheets;
}
