// Ficha do sócio para imprimir ou baixar em Excel (layout do modelo em Excel da usuária). Mesma regra da tela Fichas
// (quadroDoMes / saldoInicialDoMes / calcularMes), tudo pela competência do mês escolhido:
//  - 1ª linha de Proventos: "RETIRADA MÊS MM/AAAA", no primeiro dia do mês, com o saldo inicial do mês (o gravado para o
//    mês, se houver; senão, o saldo do mês anterior).
//  - Proventos: cada crédito e cada transferência recebida com competência no mês.
//  - Descontos: cada transferência enviada com competência no mês e cada retirada executada (com data de pagamento) com
//    competência no mês — a mesma do "Retirado" da tela —, com a data de pagamento e a descrição do lançamento.
//  - Ajuste do mês (se houver): uma linha (positivo em Proventos, negativo em Descontos), no último dia do mês.
//  - Líquido a Receber = proventos − descontos = "Saldo do mês" da tela.

import type { Movimento } from './types';
import { competenciaDoLancamento, normalizarCompetencia } from './competencia';
import { ehRetirada } from './retiradas';
import {
  fimDoMes, quadroDoMes, retiradaEhDoSocio,
  type AjusteMes, type FechamentoFicha, type Ficha, type LancamentoFicha, type SaldoInicialMes,
} from './fichas';
import { valorLancamento } from './utils';
import { gerarXlsxFormatado, type CelulaFormatada } from './xlsx-writer';

const cent = (v: number) => Math.round((Number(v) || 0) * 100) / 100;
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

export type CabecalhoFicha = { nome: string; endereco: string; logo?: string | null };
export const CABECALHO_PADRAO: CabecalhoFicha = { nome: 'GRUPO IBL', endereco: 'RUA CEL. MANOEL BANDEIRA, 1982, CENTRO, IMPERATRIZ', logo: null };

export type LinhaFichaImpressa = { data: string; descricao: string; provento?: number; desconto?: number };
export type FichaImpressa = {
  socio: string; mes: string; mesCurto: string;
  linhas: LinhaFichaImpressa[];
  totalProventos: number; totalDescontos: number; liquido: number;
  /** "Saldo do mês" que a tela mostra (o gravado, se o mês estiver fechado). */
  saldoDoMesNaTela: number;
  /** Mês fechado com valores que mudaram depois do fechamento: a ficha mostra os lançamentos atuais. */
  avisoFechamento?: string;
};

/** AAAA-MM → "out-26". */
export const mesCurto = (mes: string) => `${MESES[Number(mes.slice(5, 7)) - 1] ?? '?'}-${mes.slice(2, 4)}`;
/** AAAA-MM → "MM/AAAA". */
const mesBarra = (mes: string) => `${mes.slice(5, 7)}/${mes.slice(0, 4)}`;
const dia = (d?: string | null) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : '');

export function montarFichaImpressa(p: {
  ficha: Ficha; fichas: Ficha[]; lancamentos: LancamentoFicha[]; ajustes: AjusteMes[]; movimentos: Movimento[]; mes: string;
  fechamentos?: FechamentoFicha[]; saldosIniciais?: SaldoInicialMes[];
}): FichaImpressa {
  const mes = normalizarCompetencia(p.mes);
  const quadro = quadroDoMes([p.ficha], p.lancamentos, p.ajustes, p.movimentos, mes, p.fechamentos ?? [], p.saldosIniciais ?? [])[0]!;
  const atual = quadro.atual;
  const nome = new Map(p.fichas.map(f => [f.id, f.nome]));
  const linhas: LinhaFichaImpressa[] = [];
  const corpo: LinhaFichaImpressa[] = [];
  // 1ª linha: saldo inicial do mês (mesma regra da tela).
  linhas.push({ data: `${mes}-01`, descricao: `RETIRADA MÊS ${mesBarra(mes)}`, provento: cent(atual.saldoInicial) });
  for (const l of p.lancamentos ?? []) {
    if (normalizarCompetencia(l.competencia) !== mes) continue;
    const desc = String(l.descricao ?? '').trim();
    if (l.tipo === 'credito' && l.destinoId === p.ficha.id) corpo.push({ data: dia(l.data) || `${mes}-01`, descricao: desc || 'Crédito', provento: cent(l.valor) });
    if (l.tipo === 'transferencia') {
      if (l.destinoId === p.ficha.id) corpo.push({ data: dia(l.data) || `${mes}-01`, descricao: `Transferência recebida de ${nome.get(l.origemId ?? -1) ?? '—'}${desc ? ` — ${desc}` : ''}`, provento: cent(l.valor) });
      if (l.origemId === p.ficha.id) corpo.push({ data: dia(l.data) || `${mes}-01`, descricao: `Transferência enviada para ${nome.get(l.destinoId) ?? '—'}${desc ? ` — ${desc}` : ''}`, desconto: cent(l.valor) });
    }
  }
  // Retiradas executadas com competência no mês (as mesmas do "Retirado" da tela), pela data de pagamento.
  for (const m of p.movimentos ?? []) {
    if (!ehRetirada(m) || (m as any).vinculadoA || !retiradaEhDoSocio(m, p.ficha.nome)) continue;
    if (competenciaDoLancamento(m) !== mes || !dia(m.dataPagamento)) continue;
    corpo.push({ data: dia(m.dataPagamento), descricao: String(m.item ?? '').trim() || 'Retirada', desconto: cent(valorLancamento(m)) });
  }
  if (Math.abs(atual.ajuste) >= 0.005) {
    corpo.push({ data: fimDoMes(mes), descricao: 'Ajuste do mês', ...(atual.ajuste > 0 ? { provento: cent(atual.ajuste) } : { desconto: cent(-atual.ajuste) }) });
  }
  corpo.sort((a, b) => a.data.localeCompare(b.data));
  linhas.push(...corpo);
  const totalProventos = cent(linhas.reduce((s, l) => s + (l.provento ?? 0), 0));
  const totalDescontos = cent(linhas.reduce((s, l) => s + (l.desconto ?? 0), 0));
  const liquido = cent(totalProventos - totalDescontos);
  const aviso = quadro.fechamento && Math.abs(liquido - quadro.saldoMes) >= 0.005
    ? `Mês fechado: o saldo gravado no fechamento é ${moeda(quadro.saldoMes)}; a ficha mostra os lançamentos atuais.` : undefined;
  return { socio: p.ficha.nome, mes, mesCurto: mesCurto(mes), linhas, totalProventos, totalDescontos, liquido, saldoDoMesNaTela: quadro.saldoMes, ...(aviso ? { avisoFechamento: aviso } : {}) };
}

export const moeda = (v: number) => cent(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataBr = (d: string) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
const escHtml = (s: string) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Logo aceito: só imagem embutida (data:image/...). */
const logoValido = (l?: string | null) => (l && /^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(l) ? l : null);

/** Página própria da ficha (A4 retrato), só a ficha: sem menu, barra lateral ou botões. */
export function htmlDaFicha(f: FichaImpressa, cab: CabecalhoFicha = CABECALHO_PADRAO): string {
  const logo = logoValido(cab.logo);
  const linhas = f.linhas.map(l => `<tr><td class="c">${dataBr(l.data)}</td><td>${escHtml(l.descricao)}</td><td class="n">${l.provento !== undefined ? moeda(l.provento) : ''}</td><td class="n">${l.desconto !== undefined ? moeda(l.desconto) : ''}</td></tr>`).join('');
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Ficha ${escHtml(f.socio)} ${f.mesCurto}</title><style>
@page{size:A4 portrait;margin:15mm}*{box-sizing:border-box}body{font-family:Calibri,Arial,sans-serif;font-size:11pt;color:#000;margin:0}
.cab{display:flex;align-items:center;gap:12px;border:1px solid #000;padding:8px}.cab img{max-height:60px;max-width:140px}
.cab .t{flex:1}.cab .mes{font-weight:bold;font-size:14pt}.socio{border:1px solid #000;border-top:none;padding:6px 8px}
table{width:100%;border-collapse:collapse;margin-top:8px}th,td{border:1px solid #000;padding:4px 6px}th{background:#d9d9d9}
td.n{text-align:right;white-space:nowrap}td.c{text-align:center;white-space:nowrap}tfoot td{font-weight:bold}
tr.liq td{background:#92d050}.obs{border:1px solid #000;margin-top:8px;padding:6px 8px;min-height:60px}.aviso{font-size:9pt;margin-top:6px}
</style></head><body>
<div class="cab">${logo ? `<img src="${logo}" alt="Logo">` : ''}<div class="t"><div><b>Nome:</b> ${escHtml(cab.nome)}</div><div><b>Endereço:</b> ${escHtml(cab.endereco)}</div></div><div class="mes">${f.mesCurto}</div></div>
<div class="socio"><b>NOME DO SÓCIO</b><br>${escHtml(f.socio)}</div>
<table><thead><tr><th style="width:14%">Data</th><th>Descrição</th><th style="width:18%">Proventos</th><th style="width:18%">Descontos</th></tr></thead>
<tbody>${linhas}</tbody>
<tfoot><tr><td colspan="2">Total dos Vencimentos</td><td class="n">${moeda(f.totalProventos)}</td><td></td></tr>
<tr><td colspan="2">Total dos Descontos</td><td></td><td class="n">${moeda(f.totalDescontos)}</td></tr>
<tr class="liq"><td colspan="2">Líquido a Receber</td><td class="n" colspan="2">${moeda(f.liquido)}</td></tr></tfoot></table>
<div class="obs"><b>OBSERVAÇÃO</b></div>${f.avisoFechamento ? `<div class="aviso">${escHtml(f.avisoFechamento)}</div>` : ''}
</body></html>`;
}

/** Nome do arquivo: Ficha_<sócio>_<mês>.xlsx (sócio sem acentos/espaços; mês "out-26"). */
export function nomeArquivoFicha(f: FichaImpressa): string {
  const socio = f.socio.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '');
  return `Ficha_${socio || 'socio'}_${f.mesCurto}.xlsx`;
}

/** Mesmo layout em .xlsx: cabeçalho, tabela com bordas, totais e o líquido em verde. (O logo não vai para o Excel.) */
export function xlsxDaFicha(f: FichaImpressa, cab: CabecalhoFicha = CABECALHO_PADRAO): Uint8Array<ArrayBuffer> {
  const L: CelulaFormatada[][] = [
    [{ v: `Nome: ${cab.nome}`, e: 'negrito' }, null, null, { v: f.mesCurto, e: 'titulo' }],
    [{ v: `Endereço: ${cab.endereco}`, e: 'normal' }],
    [],
    [{ v: 'NOME DO SÓCIO', e: 'negrito' }],
    [{ v: f.socio, e: 'titulo' }],
    [],
    [{ v: 'Data', e: 'cabecalho' }, { v: 'Descrição', e: 'cabecalho' }, { v: 'Proventos', e: 'cabecalho' }, { v: 'Descontos', e: 'cabecalho' }],
    ...f.linhas.map((l): CelulaFormatada[] => [
      { v: dataBr(l.data), e: 'texto' }, { v: l.descricao, e: 'texto' },
      { v: l.provento ?? null, e: 'moeda' }, { v: l.desconto ?? null, e: 'moeda' },
    ]),
    [{ v: 'Total dos Vencimentos', e: 'cabecalho' }, { v: null, e: 'cabecalho' }, { v: f.totalProventos, e: 'moedaNegrito' }, { v: null, e: 'texto' }],
    [{ v: 'Total dos Descontos', e: 'cabecalho' }, { v: null, e: 'cabecalho' }, { v: null, e: 'texto' }, { v: f.totalDescontos, e: 'moedaNegrito' }],
    [{ v: 'Líquido a Receber', e: 'rotuloLiquido' }, { v: null, e: 'rotuloLiquido' }, { v: f.liquido, e: 'liquido' }, { v: null, e: 'liquido' }],
    [],
    [{ v: 'OBSERVAÇÃO', e: 'negrito' }],
    ...(f.avisoFechamento ? [[{ v: f.avisoFechamento, e: 'normal' as const }]] : []),
  ];
  const inicioTabela = 7; const fimTabela = inicioTabela + f.linhas.length;
  const t = (n: number) => fimTabela + n; // linhas dos totais (1-based)
  return gerarXlsxFormatado({
    nome: `Ficha ${f.mesCurto}`, linhas: L, larguras: [12, 48, 18, 18],
    mesclas: [`A1:C1`, `A2:D2`, `A5:D5`, `A${t(1)}:B${t(1)}`, `A${t(2)}:B${t(2)}`, `A${t(3)}:B${t(3)}`, `C${t(3)}:D${t(3)}`],
  });
}
