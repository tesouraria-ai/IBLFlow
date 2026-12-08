// Gerador mínimo de XLSX sem dependências: ZIP sem compressão com os XML do Office Open XML. gerarXlsx/gerarXlsxAbas: sem
// estilos. gerarXlsxFormatado: uma aba com bordas, negrito, moeda R$, preenchimento e larguras.
// Números viram células numéricas; o resto, texto em linha.
const enc = new TextEncoder();
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
function coluna(i: number) { let s = ''; i++; while (i) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); } return s; }

let TABELA_CRC: Uint32Array | null = null;
function crc32(dados: Uint8Array) {
  if (!TABELA_CRC) { TABELA_CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; TABELA_CRC[n] = c >>> 0; } }
  let c = 0xffffffff; for (let i = 0; i < dados.length; i++) c = TABELA_CRC[(c ^ dados[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function zip(arquivos: { nome: string; dados: Uint8Array }[]): Uint8Array<ArrayBuffer> {
  const partes: Uint8Array[] = []; const central: Uint8Array[] = []; let pos = 0;
  for (const a of arquivos) {
    const nome = enc.encode(a.nome); const crc = crc32(a.dados);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(8, 0, true); h.setUint32(14, crc, true);
    h.setUint32(18, a.dados.length, true); h.setUint32(22, a.dados.length, true); h.setUint16(26, nome.length, true);
    partes.push(new Uint8Array(h.buffer), nome, a.dados);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint32(16, crc, true);
    c.setUint32(20, a.dados.length, true); c.setUint32(24, a.dados.length, true); c.setUint16(28, nome.length, true); c.setUint32(42, pos, true);
    central.push(new Uint8Array(c.buffer), nome);
    pos += 30 + nome.length + a.dados.length;
  }
  const tamCentral = central.reduce((t, p) => t + p.length, 0);
  const fim = new DataView(new ArrayBuffer(22));
  fim.setUint32(0, 0x06054b50, true); fim.setUint16(8, arquivos.length, true); fim.setUint16(10, arquivos.length, true);
  fim.setUint32(12, tamCentral, true); fim.setUint32(16, pos, true);
  const todas = [...partes, ...central, new Uint8Array(fim.buffer)];
  const out = new Uint8Array(new ArrayBuffer(todas.reduce((t, p) => t + p.length, 0))); let o = 0;
  for (const p of todas) { out.set(p, o); o += p.length; }
  return out;
}

function xmlDaAba(linhas: (string | number | null | undefined)[][]): string {
  const rows = linhas.map((l, r) => `<row r="${r + 1}">${l.map((v, c) => {
    const ref = `${coluna(c)}${r + 1}`;
    if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`;
    return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(String(v ?? ''))}</t></is></c>`;
  }).join('')}</row>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`;
}

/** Uma aba (o formato de sempre). */
export function gerarXlsx(linhas: (string | number | null | undefined)[][], nomeAba = 'Planilha'): Uint8Array<ArrayBuffer> {
  return gerarXlsxAbas([{ nome: nomeAba, linhas }]);
}

/** Várias abas, na ordem dada. Nomes: até 31 caracteres, sem : \ / ? * [ ], sem repetir. */
export function gerarXlsxAbas(abas: { nome: string; linhas: (string | number | null | undefined)[][] }[]): Uint8Array<ArrayBuffer> {
  const usados = new Set<string>();
  const nomes = abas.map((a, i) => {
    let n = String(a.nome || `Planilha${i + 1}`).replace(/[:\\/?*[\]]/g, ' ').slice(0, 31).trim() || `Planilha${i + 1}`;
    while (usados.has(n.toLowerCase())) n = `${n.slice(0, 28)} ${i + 1}`;
    usados.add(n.toLowerCase());
    return n;
  });
  const arquivos: Record<string, string> = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${abas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${nomes.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${abas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`,
  };
  abas.forEach((a, i) => { arquivos[`xl/worksheets/sheet${i + 1}.xml`] = xmlDaAba(a.linhas); });
  return zip(Object.entries(arquivos).map(([nome, xml]) => ({ nome, dados: enc.encode(xml) })));
}

// ---------- XLSX com formatação (uma aba): bordas, negrito, moeda R$, preenchimento e larguras ----------
/** Estilos disponíveis (índices fixos em styles.xml). */
export type EstiloCelula = 'normal' | 'negrito' | 'titulo' | 'cabecalho' | 'texto' | 'moeda' | 'moedaNegrito' | 'liquido' | 'rotuloLiquido'
  // Estilos do modelo FECHAMENTO GERAL GRUPO IBL:
  | 'faixa' | 'negrito12' | 'moedaNegrito12' | 'grupo' | 'moedaGrupo' | 'verdeClaro' | 'moedaVerdeClaro' | 'laranja' | 'moedaLaranja'
  | 'vermelho' | 'moedaVermelho' | 'totalVerde' | 'moedaTotalVerde' | 'data' | 'titulo18' | 'moedaSimples' | 'faixaTexto' | 'textoCentro'
  // Aba RESUMO SALDOS:
  | 'cabecalhoDespesa' | 'mesAno' | 'totalReceita' | 'moedaTotalReceita' | 'totalDespesa' | 'moedaTotalDespesa' | 'saldoCaixa' | 'moedaSaldoCaixa';
const NOMES_ESTILOS: EstiloCelula[] = ['normal', 'negrito', 'titulo', 'cabecalho', 'texto', 'moeda', 'moedaNegrito', 'liquido', 'rotuloLiquido',
  'faixa', 'negrito12', 'moedaNegrito12', 'grupo', 'moedaGrupo', 'verdeClaro', 'moedaVerdeClaro', 'laranja', 'moedaLaranja',
  'vermelho', 'moedaVermelho', 'totalVerde', 'moedaTotalVerde', 'data', 'titulo18', 'moedaSimples', 'faixaTexto', 'textoCentro',
  'cabecalhoDespesa', 'mesAno', 'totalReceita', 'moedaTotalReceita', 'totalDespesa', 'moedaTotalDespesa', 'saldoCaixa', 'moedaSaldoCaixa'];
const ESTILOS = Object.fromEntries(NOMES_ESTILOS.map((n, i) => [n, i])) as Record<EstiloCelula, number>;
/** `f`: fórmula (sem "="), com `v` como valor já calculado (o Excel recalcula ao abrir). */
export type CelulaFormatada = { v: string | number | null | undefined; e?: EstiloCelula; f?: string } | string | number | null | undefined;

/** Data AAAA-MM-DD → número de série do Excel (célula com estilo 'data'). */
export const dataExcel = (iso: string): number | string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  return m ? (Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!) - Date.UTC(1899, 11, 30)) / 86400000 : '';
};

// Fontes: 0 normal · 1 negrito · 2 negrito 14 · 3 negrito branco · 4 negrito 12 · 5 negrito vermelho 12 · 6 negrito 18.
// Preenchimentos: 2 cinza · 3 verde · 4 azul (9CC2E5) · 5 vermelho (C00000) · 6 verde claro (C5E0B3) · 7 laranja (FFC000) · 8 verde total (C6EFCE)
// · 9 vermelho claro (FFC7CE) · 10 verde (A8D08D) · 11 salmão (F7CAAC). Formatos: 164 R$ · 165 dd/mm/yyyy · 166 mmm-yy (pt-BR).
const xf = (num: number, font: number, fill: number, borda: number, centro = false) =>
  `<xf numFmtId="${num}" fontId="${font}" fillId="${fill}" borderId="${borda}" xfId="0"${num ? ' applyNumberFormat="1"' : ''}${font ? ' applyFont="1"' : ''}${fill ? ' applyFill="1"' : ''}${borda ? ' applyBorder="1"' : ''}${centro ? ' applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' : '/>'}`;
const XFS = [
  xf(0, 0, 0, 0), xf(0, 1, 0, 0), xf(0, 2, 0, 0), xf(0, 1, 2, 1), xf(0, 0, 0, 1), xf(164, 0, 0, 1), xf(164, 1, 0, 1), xf(164, 1, 3, 1), xf(0, 1, 3, 1),
  xf(0, 1, 4, 1, true), xf(0, 4, 0, 1), xf(164, 4, 0, 1), xf(0, 3, 5, 1), xf(164, 3, 5, 1), xf(0, 4, 6, 1, true), xf(164, 4, 6, 1, true), xf(0, 4, 7, 1, true), xf(164, 4, 7, 1, true),
  xf(0, 5, 0, 1, true), xf(164, 5, 0, 1, true), xf(0, 1, 8, 1, true), xf(164, 1, 8, 1, true), xf(165, 0, 0, 0), xf(0, 6, 4, 1, true), xf(164, 0, 0, 0), xf(0, 0, 4, 1), xf(0, 4, 0, 1, true),
  xf(0, 1, 9, 1, true), xf(166, 0, 0, 1), xf(0, 1, 10, 1), xf(164, 1, 10, 1), xf(0, 1, 11, 1), xf(164, 1, 11, 1), xf(0, 1, 3, 1), xf(164, 1, 3, 1),
];
const ESTILOS_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
  + '<numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;R$&quot;\\ #,##0.00;[Red]\\-&quot;R$&quot;\\ #,##0.00"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/><numFmt numFmtId="166" formatCode="[$-416]mmm\\-yy;@"/></numFmts>'
  + '<fonts count="7"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font>'
  + '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="12"/><name val="Calibri"/></font><font><b/><sz val="12"/><color rgb="FFFF0000"/><name val="Calibri"/></font><font><b/><sz val="18"/><name val="Calibri"/></font></fonts>'
  + '<fills count="12"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
  + ['FFD9D9D9', 'FF92D050', 'FF9CC2E5', 'FFC00000', 'FFC5E0B3', 'FFFFC000', 'FFC6EFCE', 'FFFFC7CE', 'FFA8D08D', 'FFF7CAAC'].map(c => `<fill><patternFill patternType="solid"><fgColor rgb="${c}"/><bgColor indexed="64"/></patternFill></fill>`).join('') + '</fills>'
  + '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>'
  + '<border><left style="thin"><color auto="1"/></left><right style="thin"><color auto="1"/></right><top style="thin"><color auto="1"/></top><bottom style="thin"><color auto="1"/></bottom><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + `<cellXfs count="${XFS.length}">${XFS.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** Gráfico nativo do Excel (DrawingML) com as séries apontando para células da própria aba: editar os valores
 *  atualiza o gráfico. Intervalos no formato "B9:B18" (uma coluna). Âncora: colunas/linhas 0-based (de → até). */
export type GraficoAba = {
  tipo: 'colunas' | 'pizza'; titulo: string; categorias: string; valores: string; nomeSerie?: string;
  de: { col: number; lin: number }; ate: { col: number; lin: number }; cor?: string;
};
/** `ajustar`: colunas (0-based) com largura mínima pelo conteúdo (textos e valores fora de células mescladas). */
/** `validacoes`: lista suspensa (validação de dados "lista") nas células de `intervalo` (ex.: "J2:J500"), com os valores
 *  de `lista` (ex.: "'Listas'!$A$2:$A$40"); valor fora da lista é recusado com a mensagem `erro`. `congelar`: linhas fixas
 *  no topo (ex.: 1 = cabeçalho). */
export type ValidacaoLista = { intervalo: string; lista: string; erro?: string };
export type AbaFormatada = { nome: string; linhas: CelulaFormatada[][]; larguras?: number[]; mesclas?: string[]; paisagem?: boolean; graficos?: GraficoAba[]; ajustar?: number[]; validacoes?: ValidacaoLista[]; congelar?: number;
  /** Filtro automático no cabeçalho (intervalo, ex.: "A1:O51"). Sem ele, a aba sai como antes. */
  filtro?: string };
const nomeDaAba = (nome: string) => String(nome || 'Planilha').replace(/[:\\/?*[\]]/g, ' ').slice(0, 31).trim() || 'Planilha';

// ---------- Larguras pelo conteúdo ----------
const celulasMescladas = (mesclas: string[] = []) => {
  const set = new Set<string>();
  for (const m of mesclas) {
    const [a, b] = m.split(':').map(refParaPos);
    if (!a || !b) continue;
    for (let r = a.lin; r <= b.lin; r++) for (let c = a.col; c <= b.col; c++) set.add(`${r}:${c}`);
  }
  return set;
};
function refParaPos(ref?: string): { col: number; lin: number } | undefined {
  const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(String(ref ?? '').trim());
  if (!m) return undefined;
  const col = m[1]!.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  return { col, lin: Number(m[2]) - 1 };
}
/** Texto como aparece na célula (moeda: "R$ 1.234.567,89"), para medir a largura. */
const textoExibido = (v: unknown, e?: EstiloCelula) => typeof v === 'number'
  ? (e && /moeda/i.test(e) ? `R$ ${Math.abs(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${v < 0 ? '-' : ''}` : String(v))
  : String(v ?? '');
export function larguraPeloConteudo(aba: AbaFormatada, col: number): number {
  const mescladas = celulasMescladas(aba.mesclas);
  let max = 0;
  aba.linhas.forEach((l, r) => {
    const cel = l[col]; if (cel === null || cel === undefined || mescladas.has(`${r}:${col}`)) return;
    const { v, e } = typeof cel === 'object' ? cel : { v: cel, e: undefined };
    // Texto com a célula da direita vazia transborda (nota, título): não define a largura.
    const vizinha = l[col + 1]; const vv = vizinha !== null && typeof vizinha === 'object' ? vizinha.v : vizinha;
    if (typeof v === 'string' && (vv === null || vv === undefined || vv === '') && !mescladas.has(`${r}:${col + 1}`)) return;
    const negrito = !!e && /negrito|titulo|cabecalho|faixa|grupo|total|Centro/i.test(e);
    max = Math.max(max, textoExibido(v, e).length * (negrito ? 1.15 : 1.05));
  });
  return Math.min(80, Math.ceil(max + 3));
}

function folhaFormatada(aba: AbaFormatada, temDesenho = false): string {
  const rows = aba.linhas.map((l, r) => `<row r="${r + 1}">${l.map((cel, c) => {
    const { v, e, f } = cel !== null && typeof cel === 'object' ? cel : { v: cel, e: undefined, f: undefined };
    const ref = `${coluna(c)}${r + 1}`; const s = e ? ` s="${ESTILOS[e]}"` : '';
    if (f) return typeof v === 'number' && Number.isFinite(v) ? `<c r="${ref}"${s}><f>${esc(f)}</f><v>${v}</v></c>` : `<c r="${ref}"${s} t="str"><f>${esc(f)}</f><v>${esc(String(v ?? ''))}</v></c>`;
    if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${s}><v>${v}</v></c>`;
    if (v === null || v === undefined || v === '') return `<c r="${ref}"${s}/>`;
    return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(String(v))}</t></is></c>`;
  }).join('')}</row>`).join('');
  const larguras = [...(aba.larguras ?? [])];
  for (const c of aba.ajustar ?? []) larguras[c] = Math.max(larguras[c] ?? 8.7, larguraPeloConteudo(aba, c));
  const cols = larguras.length ? `<cols>${larguras.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w ?? 8.7}" customWidth="1"/>`).join('')}</cols>` : '';
  const merges = aba.mesclas?.length ? `<mergeCells count="${aba.mesclas.length}">${aba.mesclas.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
  const validacoes = aba.validacoes?.length ? `<dataValidations count="${aba.validacoes.length}">${aba.validacoes.map(v => `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Valor fora da lista" error="${esc(v.erro ?? 'Escolha um valor da lista.')}" sqref="${esc(v.intervalo)}"><formula1>${esc(v.lista)}</formula1></dataValidation>`).join('')}</dataValidations>` : '';
  const vista = aba.congelar ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${aba.congelar}" topLeftCell="A${aba.congelar + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${vista}<sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rows}</sheetData>${aba.filtro ? `<autoFilter ref="${aba.filtro}"/>` : ''}${merges}${validacoes}<pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${aba.paisagem ? 'landscape' : 'portrait'}"/>${temDesenho ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;
}

// ---------- Gráficos (DrawingML) ----------
const CORES_PIZZA = ['4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47', '264478', '9E480E', '636363', '997300', '255E91', '43682B'];
/** Valores do intervalo (uma coluna), para o cache do gráfico (o Excel/LibreOffice também leem das células). */
function valoresDoIntervalo(aba: AbaFormatada, intervalo: string): (string | number | null)[] {
  const [a, b] = intervalo.split(':').map(refParaPos);
  if (!a || !b) return [];
  const out: (string | number | null)[] = [];
  for (let r = a.lin; r <= b.lin; r++) {
    const cel = aba.linhas[r]?.[a.col];
    const v = cel !== null && typeof cel === 'object' ? cel.v : cel;
    out.push(v === undefined || v === '' ? null : (v as any));
  }
  return out;
}
const refAbsoluta = (nomeAba: string, intervalo: string) => {
  const [a, b] = intervalo.split(':').map(refParaPos);
  const abs = (p?: { col: number; lin: number }) => (p ? `$${coluna(p.col)}$${p.lin + 1}` : '');
  return `'${nomeAba.replace(/'/g, "''")}'!${abs(a)}:${abs(b)}`;
};
const textoRico = (t: string, sz = 1200) => `<c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${sz}" b="1"/></a:pPr><a:r><a:rPr lang="pt-BR" sz="${sz}" b="1"/><a:t>${esc(t)}</a:t></a:r></a:p></c:rich></c:tx>`;
export function xmlDoGrafico(g: GraficoAba, aba: AbaFormatada, nomeAba: string): string {
  const cats = valoresDoIntervalo(aba, g.categorias).map(v => String(v ?? ''));
  const vals = valoresDoIntervalo(aba, g.valores).map(v => (typeof v === 'number' ? v : Number(v) || 0));
  const cat = `<c:cat><c:strRef><c:f>${esc(refAbsoluta(nomeAba, g.categorias))}</c:f><c:strCache><c:ptCount val="${cats.length}"/>${cats.map((c, i) => `<c:pt idx="${i}"><c:v>${esc(c)}</c:v></c:pt>`).join('')}</c:strCache></c:strRef></c:cat>`;
  const val = `<c:val><c:numRef><c:f>${esc(refAbsoluta(nomeAba, g.valores))}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${vals.length}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('')}</c:numCache></c:numRef></c:val>`;
  const tx = `<c:tx><c:v>${esc(g.nomeSerie ?? g.titulo)}</c:v></c:tx>`;
  const fonte = (sz: number) => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${sz}"/></a:pPr><a:endParaRPr lang="pt-BR"/></a:p></c:txPr>`;
  const plot = g.tipo === 'pizza'
    ? `<c:pieChart><c:varyColors val="1"/><c:ser><c:idx val="0"/><c:order val="0"/>${tx}${cats.map((_, i) => `<c:dPt><c:idx val="${i}"/><c:bubble3D val="0"/><c:spPr><a:solidFill><a:srgbClr val="${CORES_PIZZA[i % CORES_PIZZA.length]}"/></a:solidFill><a:ln><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr></c:dPt>`).join('')}<c:dLbls><c:numFmt formatCode="0.0%" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${fonte(1000)}<c:dLblPos val="bestFit"/><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="1"/><c:showBubbleSize val="0"/><c:showLeaderLines val="1"/></c:dLbls>${cat}${val}</c:ser><c:firstSliceAng val="0"/></c:pieChart>`
    : `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/><c:ser><c:idx val="0"/><c:order val="0"/>${tx}<c:spPr><a:solidFill><a:srgbClr val="${g.cor ?? '4472C4'}"/></a:solidFill></c:spPr><c:invertIfNegative val="0"/><c:dLbls><c:numFmt formatCode="&quot;R$&quot; #,##0" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${fonte(800)}<c:dLblPos val="outEnd"/><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>${cat}${val}</c:ser><c:gapWidth val="60"/><c:axId val="10"/><c:axId val="20"/></c:barChart>`
      + `<c:catAx><c:axId val="10"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/>${fonte(800)}<c:crossAx val="20"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`
      + `<c:valAx><c:axId val="20"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="&quot;R$&quot; #,##0" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${fonte(800)}<c:crossAx val="10"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;
  const legenda = g.tipo === 'pizza' ? `<c:legend><c:legendPos val="r"/><c:overlay val="0"/>${fonte(900)}</c:legend>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:roundedCorners val="0"/><c:chart><c:title>${textoRico(g.titulo)}<c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>${plot}</c:plotArea>${legenda}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill></a:ln></c:spPr></c:chartSpace>`;
}
function xmlDoDesenho(graficos: GraficoAba[]): string {
  const ancora = (g: GraficoAba, i: number) => `<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>${g.de.col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${g.de.lin}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${g.ate.col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${g.ate.lin}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="${esc(g.titulo)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${graficos.map(ancora).join('')}</xdr:wsDr>`;
}
const rels = (itens: { id: string; tipo: string; alvo: string }[]) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${itens.map(x => `<Relationship Id="${x.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${x.tipo}" Target="${x.alvo}"/>`).join('')}</Relationships>`;

/** "A1:O51" → "$A$1:$O$51" (referência absoluta para o nome definido do filtro). */
const intervaloAbsoluto = (ref: string) => ref.split(':').map(c => c.replace(/^([A-Z]+)(\d+)$/, '$$$1$$$2')).join(':');

/** Várias abas com estilos por célula, larguras de coluna (em caracteres) e células mescladas (ex.: "A1:B1"). */
export function gerarXlsxFormatadoAbas(abas: AbaFormatada[]): Uint8Array<ArrayBuffer> {
  const usados = new Set<string>();
  const nomes = abas.map(a => { let n = nomeDaAba(a.nome); for (let i = 2; usados.has(n); i++) n = `${nomeDaAba(a.nome).slice(0, 28)} ${i}`; usados.add(n); return n; });
  // Gráficos: um desenho por aba com gráficos (xl/drawings/drawingN.xml) e um xl/charts/chartN.xml por gráfico.
  const extras: Record<string, string> = {}; const overrides: string[] = [];
  let nDesenho = 0; let nGrafico = 0;
  const temDesenho = abas.map((a, i) => {
    if (!a.graficos?.length) return false;
    const d = ++nDesenho;
    extras[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = rels([{ id: 'rId1', tipo: 'drawing', alvo: `../drawings/drawing${d}.xml` }]);
    extras[`xl/drawings/drawing${d}.xml`] = xmlDoDesenho(a.graficos);
    overrides.push(`<Override PartName="/xl/drawings/drawing${d}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`);
    const relsDesenho = a.graficos.map((g, j) => {
      const n = ++nGrafico;
      extras[`xl/charts/chart${n}.xml`] = xmlDoGrafico(g, a, nomes[i]!);
      overrides.push(`<Override PartName="/xl/charts/chart${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`);
      return { id: `rId${j + 1}`, tipo: 'chart', alvo: `../charts/chart${n}.xml` };
    });
    extras[`xl/drawings/_rels/drawing${d}.xml.rels`] = rels(relsDesenho);
    return true;
  });
  const arquivos: Record<string, string> = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${abas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${overrides.join('')}</Types>`,
    '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${nomes.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${abas.some(a => a.filtro) ? `<definedNames>${abas.flatMap((a, i) => a.filtro ? [`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${esc("'" + nomes[i]!.replace(/'/g, "''") + "'")}!${intervaloAbsoluto(a.filtro)}</definedName>`] : []).join('')}</definedNames>` : ''}</workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${abas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${abas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': ESTILOS_XML,
  };
  abas.forEach((a, i) => { arquivos[`xl/worksheets/sheet${i + 1}.xml`] = folhaFormatada(a, temDesenho[i]); });
  Object.assign(arquivos, extras);
  return zip(Object.entries(arquivos).map(([n, xml]) => ({ nome: n, dados: enc.encode(xml) })));
}

/** Uma aba com estilos por célula, larguras de coluna (em caracteres) e células mescladas (ex.: "A1:B1"). */
export function gerarXlsxFormatado(aba: { nome: string; linhas: CelulaFormatada[][]; larguras?: number[]; mesclas?: string[] }): Uint8Array<ArrayBuffer> {
  return gerarXlsxFormatadoAbas([aba]);
}
