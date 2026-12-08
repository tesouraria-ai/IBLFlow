// Extrato em PDF do Mercado Pago (conta Vendas Online). Layout próprio: cabeçalho com titular, CPF/CNPJ, período e saldos;
// tabela "Data | Descrição | ID da operação | Valor | Saldo". Cada movimento tem UMA linha-âncora (data dd-mm-aaaa, ID da
// operação, "R$ valor" e "R$ saldo"); a descrição fica em 1 a 4 linhas acima e abaixo dela. Só o layout muda: o restante da
// importação (conta, duplicados, gravação) é o mesmo. Tipos vêm por "import type", sem ciclo com extrato-parser.
import type { LinhaPdf, ExtratoParseResult } from './extrato-parser';
import { RAZOES_POR_EMPRESA, empresaDoTitular } from './classificador';
import { lerValorNumero } from './valor-numero';

export const LAYOUT_MERCADO_PAGO = 'MERCADO PAGO';
/** Conta de destino dos movimentos do Mercado Pago (na empresa do titular). */
export const CONTA_MERCADO_PAGO = 'Vendas Online';
/** Filial que a conta Vendas Online de cada empresa já usa no cadastro (RA: Açailândia). */
const FILIAL_VENDAS_ONLINE: Record<string, string> = { RA: 'Filial - Açailândia' };
/** Linhas da mesma operação ficam a até 12 pt uma da outra; operações diferentes a 23 pt ou mais (medido nos PDFs).
 *  Na mesma página, distância menor que 18 pt = mesmo bloco. */
const LIMITE_MESMO_BLOCO = 18;
/** Reserva: texto a até 4 linhas da âncora mais próxima é descrição dela (o que não cai em bloco com uma âncora só). */
const MAX_LINHAS_DESCRICAO = 4;

const semAcento = (valor: string) => valor.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
/** Âncora: a linha COMEÇA com a data dd-mm-aaaa e tem, depois dela, o ID (11 ou 12 dígitos) seguido de "R$ valor" e
 *  "R$ saldo". O texto entre a data e o ID (e o que vier depois do saldo) é descrição, na ordem em que aparece. */
const ANCORA_LINHA = /^\s*(\d{2}-\d{2}-\d{4})\s+(.*?)(?<!\d)(\d{11,12})(?!\d)\s+R\$\s*(-?[\d.]+,\d{2})\s+R\$\s*(-?[\d.]+,\d{2})\s*(.*)$/;
const CABECALHO_TABELA = /ID DA OPERACAO/i;

/** Valor no formato brasileiro ("-1.234,56" → -1234.56). */
export function valorBrasil(texto: string): number {
  return lerValorNumero(texto) ?? 0;
}

/** O texto é um extrato do Mercado Pago (conta Vendas Online)? */
export function ehExtratoMercadoPago(linhas: LinhaPdf[] | string): boolean {
  const t = semAcento(typeof linhas === 'string' ? linhas : linhas.map(l => l.texto).join('\n'));
  return t.includes('EXTRATO DE CONTA') && t.includes('DETALHE DOS MOVIMENTOS') && t.includes('ID DA OPERACAO') && t.includes('MERCADO PAGO INSTITUICAO DE PAGAMENTO');
}

export type CabecalhoMercadoPago = {
  titular?: string; cpfCnpj?: string; conta?: string;
  periodoInicio?: string; periodoFim?: string;
  saldoInicial?: number; saldoFinal?: number; entradas?: number; saidas?: number;
};

const iso = (dd: string, mm: string, aaaa: string) => `${aaaa}-${mm}-${dd}`;

/** Cabeçalho: titular (linha antes de "CPF/CNPJ", ou o que vem antes dele na mesma linha), CPF/CNPJ, conta, período e saldos. */
export function cabecalhoMercadoPago(linhas: LinhaPdf[]): CabecalhoMercadoPago {
  const texto = linhas.map(l => semAcento(l.texto)).join('\n');
  const r: CabecalhoMercadoPago = {};
  const idxCpf = linhas.findIndex(l => /CPF\/CNPJ/i.test(l.texto));
  if (idxCpf >= 0) {
    const mesma = linhas[idxCpf]!.texto.split(/CPF\/CNPJ/i)[0]!.trim();
    const anterior = [...linhas.slice(0, idxCpf)].reverse().map(l => l.texto.trim()).find(t => t && !/EXTRATO|DETALHE/i.test(t)) ?? '';
    const titular = (mesma || anterior).replace(/\s+/g, ' ').trim();
    if (titular) r.titular = titular;
  }
  const cpf = texto.match(/CPF\/CNPJ:\s*(\d{11,14})/); if (cpf) r.cpfCnpj = cpf[1];
  const conta = texto.match(/CONTA:\s*(\d+)/); if (conta) r.conta = conta[1];
  const periodo = texto.match(/PERIODO:\s*DE\s*(\d{2})-(\d{2})-(\d{4})\s*AL\s*(\d{2})-(\d{2})-(\d{4})/);
  if (periodo) { r.periodoInicio = iso(periodo[1]!, periodo[2]!, periodo[3]!); r.periodoFim = iso(periodo[4]!, periodo[5]!, periodo[6]!); }
  const valor = (rotulo: RegExp) => { const m = texto.match(rotulo); return m ? valorBrasil(m[1]!) : undefined; };
  r.saldoInicial = valor(/SALDO INICIAL:\s*R\$\s*(-?[\d.]+,\d{2})/);
  r.saldoFinal = valor(/SALDO FINAL:\s*R\$\s*(-?[\d.]+,\d{2})/);
  r.entradas = valor(/ENTRADAS:\s*R\$\s*(-?[\d.]+,\d{2})/);
  r.saidas = valor(/SAIDAS:\s*R\$\s*(-?[\d.]+,\d{2})/);
  return r;
}

/** Linhas que não são movimento nem descrição: cabeçalho da tabela (repetido em cada página), "n/13", rodapé. */
function ehRuido(texto: string): boolean {
  const t = texto.trim();
  return !t || CABECALHO_TABELA.test(semAcento(t)) || /^\d+\s*\/\s*\d+$/.test(t) || /MERCADO PAGO INSTITUI/.test(semAcento(t));
}

type Ancora = { data: string; partes: string[]; id: string; valor: string; saldo: string };
type ItemSeq = { texto: string; pagina?: number; y: number; ancora?: Ancora };
/** Operação lida: a âncora, a descrição na ordem e se a descrição precisa de conferência (bloco sem uma âncora só). */
export type OperacaoLida = { ancora: Ancora; descricao: string[]; conferir: boolean; pagina?: number; y: number };

const soNumeros = (t: string) => t.replace(/\s+/g, ' ').trim();
const lerAncora = (texto: string): Ancora | undefined => {
  const m = texto.match(ANCORA_LINHA);
  if (!m) return undefined;
  const [, data, antes, id, valor, saldo, depois] = m;
  const partes = [soNumeros(antes ?? ''), soNumeros(depois ?? '')].filter(Boolean);
  return { data: data!, partes, id: id!, valor: valor!, saldo: saldo! };
};

/** Blocos verticais: linhas consecutivas da mesma página a menos de LIMITE_MESMO_BLOCO pt (ou de páginas diferentes, que
 *  não se comparam pelo y, ficam em blocos diferentes). */
function blocosDoTexto(seq: ItemSeq[]): number[][] {
  const blocos: number[][] = [];
  seq.forEach((s, i) => {
    const ultimo = blocos[blocos.length - 1];
    const anterior = ultimo ? seq[ultimo[ultimo.length - 1]!]! : undefined;
    const mesmo = !!anterior && anterior.pagina === s.pagina && Math.abs(anterior.y - s.y) < LIMITE_MESMO_BLOCO;
    if (mesmo) ultimo!.push(i); else blocos.push([i]);
  });
  // Pé de página sem âncora: junta-se ao primeiro bloco da página seguinte (depois do cabeçalho, já removido).
  for (let k = 0; k < blocos.length - 1; k++) {
    const atual = blocos[k]!; const proximo = blocos[k + 1]!;
    const temAncora = atual.some(i => seq[i]!.ancora);
    if (!temAncora && seq[atual[0]!]!.pagina !== seq[proximo[0]!]!.pagina) {
      blocos[k + 1] = [...atual, ...proximo];
      blocos[k] = [];
    }
  }
  return blocos.filter(b => b.length);
}

/** Operações: bloco com uma âncora = operação (descrição do bloco, na ordem). Bloco com 0 ou 2+ âncoras: cada texto vai para a
 *  âncora mais próxima na sequência (regra de reserva) e a operação vai para "conferir descrição". */
function montarOperacoes(seq: ItemSeq[]): OperacaoLida[] {
  const ancorasIdx = seq.map((s, i) => (s.ancora ? i : -1)).filter(i => i >= 0);
  const donos = new Map<number, number[]>(ancorasIdx.map(a => [a, []]));
  const reserva: { texto: number; dono: number }[] = [];
  const suspeitas = new Set<number>();
  const blocos = blocosDoTexto(seq);
  blocos.forEach((bloco, b) => {
    const ancoras = bloco.filter(i => seq[i]!.ancora);
    if (ancoras.length === 1) {
      donos.get(ancoras[0]!)!.push(...bloco);
      return;
    }
    // Sem âncora: texto de topo ou de pé de página acompanha a operação da página vizinha (anterior no topo, seguinte no
    // pé); no meio da página, a âncora mais próxima. Com 2+ âncoras: a mais próxima. Tudo isso vai para "conferir".
    const pagina = seq[bloco[0]!]!.pagina;
    const topo = b === 0 || seq[blocos[b - 1]![0]!]!.pagina !== pagina; // primeiro bloco da página
    const pe = b === blocos.length - 1 || seq[blocos[b + 1]![0]!]!.pagina !== pagina; // último bloco da página
    for (const i of bloco) {
      if (seq[i]!.ancora) { suspeitas.add(i); donos.get(i)!.push(i); continue; }
      const anterior = [...ancorasIdx].reverse().find(a => a < i);
      const posterior = ancorasIdx.find(a => a > i);
      const dA = anterior !== undefined ? i - anterior : Infinity;
      const dP = posterior !== undefined ? posterior - i : Infinity;
      if (Math.min(dA, dP) > MAX_LINHAS_DESCRICAO) continue;
      const preferido = ancoras.length === 0 && topo && !pe ? anterior : ancoras.length === 0 && pe && !topo ? posterior : (dP <= dA ? posterior : anterior);
      const dono = preferido !== undefined ? preferido : (dP <= dA ? posterior! : anterior!);
      donos.get(dono)!.push(i);
      reserva.push({ texto: i, dono });
      suspeitas.add(dono);
    }
  });
  return ancorasIdx.map(a => {
    const itens = [...new Set([...(donos.get(a) ?? []), a])].sort((x, y) => x - y); // a âncora entra uma vez
    const descricao: string[] = [];
    for (const i of itens) {
      const s = seq[i]!;
      if (s.ancora) descricao.push(...s.ancora.partes); else descricao.push(soNumeros(s.texto));
    }
    return { ancora: seq[a]!.ancora!, descricao, conferir: suspeitas.has(a), pagina: seq[a]!.pagina, y: seq[a]!.y };
  });
}

/** Descrição limpa: sem data dd-mm-aaaa, sem ID da operação e sem "R$" (os valores vão para os campos próprios). */
export function descricaoLimpa(partes: string[]): string {
  return partes.join(' ')
    .replace(/\d{2}-\d{2}-\d{4}/g, ' ')
    .replace(/R\$\s*-?[\d.]+,\d{2}/g, ' ')
    .replace(/R\$/g, ' ')
    .replace(/(?<!\d)\d{11,12}(?!\d)/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

/** Linhas do extrato (com a página): cabeçalho, movimentos e a conferência do saldo e dos totais lidos. */
export function resultadoMercadoPago(linhas: LinhaPdf[]): ExtratoParseResult {
  const cabecalho = cabecalhoMercadoPago(linhas);
  // A tabela começa na linha de cabeçalho ("ID da operação"); antes, é o cabeçalho do extrato.
  const inicio = linhas.findIndex(l => CABECALHO_TABELA.test(semAcento(l.texto)));
  const seq: ItemSeq[] = [];
  for (const l of linhas.slice(inicio < 0 ? linhas.length : inicio)) {
    if (ehRuido(l.texto)) continue;
    const ancora = lerAncora(l.texto);
    seq.push({ texto: l.texto, pagina: l.pagina, y: l.y, ...(ancora ? { ancora } : {}) });
  }
  const operacoes = montarOperacoes(seq);
  const empresa = cabecalho.titular ? empresaDoTitular(cabecalho.titular) : undefined;
  const rows = operacoes.map(({ ancora, descricao }) => {
    const valor = valorBrasil(ancora.valor);
    return {
      DATA: iso(ancora.data.slice(0, 2), ancora.data.slice(3, 5), ancora.data.slice(6, 10)),
      LANCAMENTO: descricaoLimpa(descricao),
      VALOR: ancora.valor,
      FLUXO: valor < 0 ? 'SAÍDA' : 'ENTRADA',
      SALDO: String(valorBrasil(ancora.saldo)),
      DCTO: ancora.id,
      LAYOUT: LAYOUT_MERCADO_PAGO,
    } as Record<string, string>;
  });
  const conferirDescricao = operacoes.filter(o => o.conferir).map(o => ({ dcto: o.ancora.id, data: iso(o.ancora.data.slice(0, 2), o.ancora.data.slice(3, 5), o.ancora.data.slice(6, 10)), lancamento: descricaoLimpa(o.descricao) }));
  // Conferência de verdade: o que foi lido (entradas e saídas) tem de bater com o cabeçalho; o saldo também.
  const centavos = (v: number) => Math.round(v * 100) / 100;
  const lidasEntradas = centavos(operacoes.reduce((t, o) => (valorBrasil(o.ancora.valor) > 0 ? t + valorBrasil(o.ancora.valor) : t), 0));
  const lidasSaidas = centavos(operacoes.reduce((t, o) => (valorBrasil(o.ancora.valor) < 0 ? t + valorBrasil(o.ancora.valor) : t), 0));
  const soma = (cabecalho.saldoInicial ?? 0) + (cabecalho.entradas ?? 0) + (cabecalho.saidas ?? 0);
  const diferenca = cabecalho.saldoFinal !== undefined ? centavos(soma - cabecalho.saldoFinal) : undefined;
  const diferencaEntradas = cabecalho.entradas !== undefined ? centavos(lidasEntradas - cabecalho.entradas) : undefined;
  const diferencaSaidas = cabecalho.saidas !== undefined ? centavos(lidasSaidas - cabecalho.saidas) : undefined;
  const ok = diferenca === 0 && diferencaEntradas === 0 && diferencaSaidas === 0;
  return {
    rows,
    texto: linhas.map(l => l.texto).join('\n'),
    ...(empresa ? { empresa, conta: CONTA_MERCADO_PAGO, banco: CONTA_MERCADO_PAGO, ...(FILIAL_VENDAS_ONLINE[empresa] ? { filial: FILIAL_VENDAS_ONLINE[empresa] } : {}) } : {}),
    ...(cabecalho.periodoFim ? { dataOperacao: cabecalho.periodoFim } : {}),
    ...(cabecalho.saldoInicial !== undefined ? { saldoAnterior: cabecalho.saldoInicial } : {}),
    conferencia: {
      saldoInicial: cabecalho.saldoInicial, entradas: cabecalho.entradas, saidas: cabecalho.saidas, saldoFinal: cabecalho.saldoFinal, diferenca, ok,
      lidas: { quantidade: operacoes.length, entradas: lidasEntradas, saidas: lidasSaidas }, diferencaEntradas, diferencaSaidas,
    },
    conferirDescricao,
  } as ExtratoParseResult;
}

/** Razões sociais do grupo, sem espaços (ex.: "IBL", "RATELECOMUNICACOES"). */
const RAZOES_DO_GRUPO = new Set(Object.values(RAZOES_POR_EMPRESA).flat().map(r => r.replace(/[^A-Z0-9]/g, '')).filter(r => r.length >= 3));

/** Grupo do Mercado Pago: uma razão social do grupo aparece no histórico como palavras seguidas, juntadas sem espaço
 *  ("I B L Banda Larga" → "IBL"). Compara sequências de palavras inteiras, não substrings ("BIBLIOTECA" não é IBL). */
function ehEmpresaDoGrupo(historico: string): boolean {
  const palavras = semAcento(historico).replace(/[^A-Z0-9 ]/g, ' ').split(' ').filter(Boolean);
  for (let i = 0; i < palavras.length; i++) {
    let juntado = '';
    for (let j = i; j < Math.min(palavras.length, i + 6); j++) {
      juntado += palavras[j];
      if (RAZOES_DO_GRUPO.has(juntado)) return true;
    }
  }
  return false;
}

/** Classificação dos movimentos do Mercado Pago (conta Vendas Online).
 *  Entrada: Reembolso de pagamento fica sem classificação (o analista confere); as demais (liberação de dinheiro, reembolso
 *  de transferência enviada, devolução de Pix enviado, Pix recebido) são RECEITAS / Vendas Online.
 *  Saída: para empresa do grupo → REPASSES ( D ); as demais (Pix enviado a pessoa, cancelamento de Pix recebido) → Estornos. */
export function classificarMercadoPago(historico: string, fluxo: 'ENTRADA' | 'SAÍDA'): { classificacao: string; planoContas: string; centroCusto: string } {
  const t = semAcento(historico);
  if (fluxo === 'ENTRADA') {
    if (/REEMBOLSO DE PAGAMENTO/.test(t)) return { classificacao: '', planoContas: '', centroCusto: '' };
    return { classificacao: 'RECEITAS', planoContas: CONTA_MERCADO_PAGO, centroCusto: '' };
  }
  if (ehEmpresaDoGrupo(t)) return { classificacao: 'REPASSES ( D )', planoContas: 'Transferencias bancarias entre filiais', centroCusto: '' };
  return { classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Estornos', centroCusto: '' };
}
