// Extrato CSV do MODOBANK (conta "MODOBANK MLNET", empresa ML NET). Layout próprio, detectado pelo cabeçalho exato:
//   Descrição;Referência 1;Referência 2;Referência 3;Creditado;Debitado;Data;Valor;Saldo
// Data "dd/mm/aaaa hh:mm:ss" (usa só a data); Valor com vírgula decimal, negativo = saída; ponto-e-vírgula como separador.
//
// Classificação:
//   "Recebimento Pix (CRÉDITO)"  → RECEITAS · Retorno (descrição: "<pagador> - Recebimento Pix (CRÉDITO) - Transação #n")
//   "Serviços DÉBITO"            → DESPESAS FINANCEIRAS · Tarifas Bancárias ("Tarifa Modo Pagamentos - Transação #n")
//   "Transação Pix (DÉBITO)" com Creditado = ML NET → REPASSES ( D ) · transferência entre filiais (saldo enviado à Capanema)
//   demais → classificador normal.
// Par da transferência: o débito do Modobank e o crédito "PIX RECEBIDO REM: M L NET…" da conta da ML NET, com o mesmo
// valor e data igual ou no dia útil seguinte, são a mesma transferência (REPASSES ( C ) no crédito, sem o limite do Pix).
import { classificarMovimento, empresaDoTitular } from './classificador';
import type { ExtratoParseResult } from './extrato-parser';
import { lerValorNumero } from './valor-numero';
import { corrigirAcentos, semBom } from './texto-extrato';

export const LAYOUT_MODOBANK = 'MODOBANK';
/** Conta do cadastro sugerida para o extrato do Modobank (e empresa dela: ML NET). */
export const CONTA_MODOBANK = 'MODOBANK MLNET';
export const EMPRESA_MODOBANK = 'ML NET';
const CABECALHO_MODOBANK = 'Descrição;Referência 1;Referência 2;Referência 3;Creditado;Debitado;Data;Valor;Saldo';

/** Número da transação ("Transação #123") e o E2E do Pix quando vier na Referência 1. */
const RE_TRANSACAO = /Transa[çc][ãa]o\s*#\s*(\d+)/i;
const RE_E2E = /^E[0-9A-Za-z]{20,}$/;

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

/** Detecta o extrato do Modobank pelo cabeçalho exato (primeira linha não vazia, sem BOM). */
export function ehExtratoModobank(texto: string): boolean {
  const primeira = corrigirAcentos(semBom(String(texto ?? ''))).split(/\r?\n/).map(l => l.trim()).find(l => l !== '');
  // Sem acento e maiúsculas: reconhece o cabeçalho mesmo se o Excel salvou os acentos de outro jeito.
  return !!primeira && semAcento(primeira) === semAcento(CABECALHO_MODOBANK);
}

/** Separa uma linha ";" respeitando aspas. */
function campos(linha: string): string[] {
  const out: string[] = []; let atual = ''; let aspas = false;
  for (let i = 0; i < linha.length; i++) {
    const c = linha[i]!;
    if (c === '"') { if (aspas && linha[i + 1] === '"') { atual += '"'; i++; } else aspas = !aspas; }
    else if (c === ';' && !aspas) { out.push(atual.trim()); atual = ''; }
    else atual += c;
  }
  out.push(atual.trim());
  return out;
}

/** "dd/mm/aaaa hh:mm:ss" → { data: "aaaa-mm-dd", dataHora: "aaaa-mm-dd hh:mm:ss" } (null se não for data). */
export function dataDoModobank(v: string): { data: string; dataHora: string } | null {
  const m = String(v ?? '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  const data = `${m[3]}-${m[2]}-${m[1]}`;
  const hora = `${m[4] ?? '00'}:${m[5] ?? '00'}:${m[6] ?? '00'}`;
  return { data, dataHora: `${data} ${hora}` };
}

/** Número com vírgula decimal ("-241,09", "1.234,50"). Sinal preservado. null se vazio ou inválido. */
export function valorDoModobank(v: string): number | null {
  // Ponto ou vírgula decimal, sinal: leitura única em valor-numero.ts.
  return lerValorNumero(v);
}

/** Dia útil seguinte (pula sábado e domingo; feriados não são considerados). */
export function diaUtilSeguinte(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  do { d.setUTCDate(d.getUTCDate() + 1); } while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 10);
}

export type LinhaModobank = {
  ordem: number; linha: number; data: string; dataHora: string; descricao: string; transacao: string; e2e: string;
  creditado: string; debitado: string; valor: number; saldo: number | null; classificacao: string; planoContas: string; item: string;
};

/** Número da transação: "Transação #n" em qualquer coluna; sem ela, a Referência com "#n". */
function transacaoDaLinha(campos3: string[]): string {
  for (const c of campos3) { const m = c.match(RE_TRANSACAO); if (m) return m[1]!; }
  for (const c of campos3) { const m = c.match(/#\s*(\d+)/); if (m) return m[1]!; }
  return '';
}

/** Classifica uma linha do Modobank (regras do cabeçalho deste arquivo). */
export function classificarModobank(descricao: string, creditado: string, valor: number): { classificacao: string; planoContas: string } {
  const d = semAcento(descricao);
  const fluxo = valor >= 0 ? 'ENTRADA' : 'SAÍDA';
  if (d.includes('RECEBIMENTO PIX (CREDITO)')) return { classificacao: 'RECEITAS', planoContas: 'Retorno' };
  if (d.includes('SERVICOS DEBITO') || d.includes('SERVICOS DÉBITO')) return { classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias' };
  if (d.includes('TRANSACAO PIX (DEBITO)') && empresaDoTitular(creditado) === 'ML NET') {
    return { classificacao: 'REPASSES ( D )', planoContas: 'Transferencias bancarias entre filiais' };
  }
  const r = classificarMovimento(descricao, fluxo, '', Math.abs(valor));
  return { classificacao: r.classificacao, planoContas: r.planoContas };
}

/** Texto gravado no lançamento (item), conforme a regra do tipo. */
function itemDoModobank(descricao: string, debitado: string, transacao: string): string {
  const d = semAcento(descricao);
  const n = transacao ? ` - Transação #${transacao}` : '';
  if (d.includes('RECEBIMENTO PIX (CREDITO)')) return `${debitado || '(sem pagador)'} - Recebimento Pix (CRÉDITO)${n}`;
  if (d.includes('SERVICOS DEBITO') || d.includes('SERVICOS DÉBITO')) return `Tarifa Modo Pagamentos${n}`;
  return `${descricao}${n}`;
}

/** Lê o extrato do Modobank: linhas (sem vazias e sem "'---"), com classificação e documento. */
export function lerExtratoModobank(texto: string): ExtratoParseResult {
  // Acentos corrigidos e BOM removido antes de tudo: cabeçalho e classificação dependem do texto certo.
  const txt = corrigirAcentos(semBom(String(texto ?? '')));
  const linhas = txt.split(/\r?\n/);
  const cabecalhoIdx = linhas.findIndex(l => semAcento(l.trim()) === semAcento(CABECALHO_MODOBANK));
  const lidas: LinhaModobank[] = [];
  const ocorrencias = new Map<string, number>();
  let ordem = 0;
  for (let i = cabecalhoIdx + 1; i < linhas.length; i++) {
    const bruta = linhas[i]!.trim();
    if (!bruta || /^'?-{3}/.test(bruta) || /^[;\s']+$/.test(bruta)) continue;
    const c = campos(bruta);
    const [descricao = '', ref1 = '', ref2 = '', ref3 = '', creditado = '', debitado = '', dataTxt = '', valorTxt = '', saldoTxt = ''] = c;
    const data = dataDoModobank(dataTxt);
    const valor = valorDoModobank(valorTxt);
    if (!descricao || !data || valor === null) continue;
    const transacao = transacaoDaLinha([descricao, ref1, ref2, ref3]);
    const e2e = [ref1, ref2, ref3].find(r => RE_E2E.test(r)) ?? '';
    const { classificacao, planoContas } = classificarModobank(descricao, creditado, valor);
    const item = itemDoModobank(descricao, debitado, transacao);
    lidas.push({
      ordem: ordem++, linha: i + 1, data: data.data, dataHora: data.dataHora, descricao, transacao, e2e,
      creditado, debitado, valor, saldo: valorDoModobank(saldoTxt), classificacao, planoContas, item,
    });
  }
  // Documento (dedupe): Transação #n e o E2E. Sem número, a ocorrência do mesmo texto no mesmo dia e valor diferencia.
  const rows: Record<string, string>[] = lidas.map(l => {
    let documento = [l.transacao ? `Transação #${l.transacao}` : '', l.e2e].filter(Boolean).join(' | ');
    if (!documento) {
      const chave = `${l.dataHora}|${l.valor}|${l.descricao}`;
      const k = (ocorrencias.get(chave) ?? 0) + 1; ocorrencias.set(chave, k);
      documento = `${chave}|${k}`;
    }
    return {
      item: l.item, valor: String(Math.abs(l.valor)), fluxo: l.valor >= 0 ? 'ENTRADA' : 'SAÍDA', dataLancamento: l.data, documento,
      LAYOUT: LAYOUT_MODOBANK, CLASSIFICACAO: l.classificacao, PLANO: l.planoContas, CREDITADO: l.creditado, DEBITADO: l.debitado,
      VALOR_ASSINADO: String(l.valor), ...(l.saldo !== null ? { saldo: String(l.saldo) } : {}),
    };
  });
  const conferencia = conferenciaModobank(lidas);
  return { rows, conta: CONTA_MODOBANK, texto: txt, dataOperacao: lidas.reduce<string | undefined>((m, l) => (!m || l.data > m ? l.data : m), undefined), conferencia, avisos: avisosModobank(lidas) };
}

/** Trava de segurança: valores fora do padrão não bloqueiam, mas pedem conferência na prévia. */
export const LIMITE_RECEBIMENTO_PIX_MODOBANK = 5000;
export const TARIFA_MODOBANK = 0.2;
export function avisosModobank(lidas: LinhaModobank[]): string[] {
  const avisos: string[] = [];
  const reais = (n: number) => `R$ ${Math.abs(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  for (const l of lidas) {
    const n = l.transacao ? ` (Transação #${l.transacao})` : '';
    if (l.planoContas === 'Retorno' && l.valor > LIMITE_RECEBIMENTO_PIX_MODOBANK) {
      avisos.push(`Recebimento Pix de ${reais(l.valor)}${n}, acima de R$ 5.000,00: valor fora do padrão, conferir leitura do arquivo.`);
    }
    if (l.planoContas === 'Tarifas Bancárias' && Math.abs(Math.abs(l.valor) - TARIFA_MODOBANK) > 0.005) {
      avisos.push(`Tarifa de ${reais(l.valor)}${n} diferente de R$ 0,20: valor fora do padrão, conferir leitura do arquivo.`);
    }
  }
  return avisos;
}

/** Conferência do saldo: saldo inicial (saldo da 1ª operação − valor dela) + Σ valores = saldo final (coluna Saldo). */
export function conferenciaModobank(lidas: LinhaModobank[]): NonNullable<ExtratoParseResult['conferencia']> {
  const ordenadas = [...lidas].sort((a, b) => a.dataHora.localeCompare(b.dataHora) || a.ordem - b.ordem);
  const entradas = lidas.filter(l => l.valor > 0).reduce((s, l) => s + l.valor, 0);
  const saidas = lidas.filter(l => l.valor < 0).reduce((s, l) => s + Math.abs(l.valor), 0);
  const primeira = ordenadas[0];
  const ultima = ordenadas[ordenadas.length - 1];
  if (!primeira || !ultima || ultima.saldo === null || primeira.saldo === null) {
    return { entradas: round(entradas), saidas: round(saidas), lidas: { quantidade: lidas.length, entradas: round(entradas), saidas: round(saidas) }, ok: false };
  }
  const saldoInicial = round(primeira.saldo - primeira.valor);
  const saldoFinal = round(ultima.saldo);
  const esperado = round(saldoInicial + lidas.reduce((s, l) => s + l.valor, 0));
  const diferenca = round(esperado - saldoFinal);
  return {
    saldoInicial, entradas: round(entradas), saidas: round(saidas), saldoFinal, diferenca,
    lidas: { quantidade: lidas.length, entradas: round(entradas), saidas: round(saidas) }, ok: Math.abs(diferenca) < 0.005,
  };
}
const round = (n: number) => Math.round(n * 100) / 100;

/** Transferência do Modobank (débito REPASSES ( D )) ou crédito da ML NET candidato a par. */
export type PontaTransferencia = { id: string; valor: number; data: string };

/** Pareia cada débito do Modobank com um crédito da ML NET: mesmo valor (±0,01) e data igual ou no dia útil seguinte.
 *  Um para um: cada lançamento entra em no máximo um par. Mais antigos primeiro. */
export function casarTransferenciasModobank(debitos: PontaTransferencia[], creditos: PontaTransferencia[]): { debito: string; credito: string }[] {
  const usados = new Set<string>();
  const pares: { debito: string; credito: string }[] = [];
  for (const d of [...debitos].sort((a, b) => a.data.localeCompare(b.data) || a.id.localeCompare(b.id))) {
    const datas = new Set([d.data, diaUtilSeguinte(d.data)]);
    const c = creditos.find(x => !usados.has(x.id) && datas.has(x.data) && Math.abs(Math.abs(x.valor) - Math.abs(d.valor)) <= 0.01);
    if (c) { usados.add(c.id); pares.push({ debito: d.id, credito: c.id }); }
  }
  return pares;
}

/** Crédito da ML NET do tipo "PIX RECEBIDO REM: M L NET…" (candidato a par da transferência do Modobank). */
export function ehCreditoMLNetPix(item: string): boolean {
  return /PIX\s+RECEBIDO\s+REM:?\s*M\s*L\s*NET/.test(semAcento(item));
}

/** Lançamento para o planejamento do par (novo, da importação, ou já no app). */
export type MovimentoPar = PontaTransferencia & { item: string; classificacao?: string; status?: string; conciliadoCom?: string; banco?: string };
export type PlanoParesModobank = {
  /** Ids dos lançamentos NOVOS da importação que viram REPASSES ( C ) (importação da ML NET). */
  novosReclassificar: string[];
  /** Lançamentos JÁ NO APP que viram REPASSES ( C ) (importação do Modobank): mostrar na prévia e gravar só com confirmação. */
  existentesReclassificar: MovimentoPar[];
  pares: { debito: string; credito: string }[];
};

/** Planeja os pares da transferência Modobank → ML NET. `contaEhModobank` ou `contaEhMLNet` dizem de qual lado é a importação.
 *  Um crédito já conciliado com extrato (vínculo) não é reclassificado. */
export function planejarParesModobank(novos: MovimentoPar[], existentes: MovimentoPar[], opcoes: { contaEhModobank: boolean; contaEhMLNet: boolean }): PlanoParesModobank {
  const vazio: PlanoParesModobank = { novosReclassificar: [], existentesReclassificar: [], pares: [] };
  if (opcoes.contaEhModobank) {
    const debitos = novos.filter(m => m.classificacao === 'REPASSES ( D )');
    const creditos = existentes.filter(m => m.valor > 0 && ehCreditoMLNetPix(m.item) && m.status !== 'conciliado' && !m.conciliadoCom);
    const pares = casarTransferenciasModobank(debitos, creditos);
    const ids = new Set(pares.map(p => p.credito));
    return { ...vazio, pares, existentesReclassificar: creditos.filter(c => ids.has(c.id)) };
  }
  if (opcoes.contaEhMLNet) {
    const creditos = novos.filter(m => m.valor > 0 && ehCreditoMLNetPix(m.item));
    const debitos = existentes.filter(m => m.classificacao === 'REPASSES ( D )' && m.banco === CONTA_MODOBANK);
    const pares = casarTransferenciasModobank(debitos, creditos);
    return { ...vazio, pares, novosReclassificar: pares.map(p => p.credito) };
  }
  return vazio;
}
