// Funções compartilhadas pelas importações e conferências.
import { textoNormalizado, valorDataExcel } from './xlsx-parser';

const MESES: Record<string, string> = { JAN: '01', FEV: '02', MAR: '03', ABR: '04', MAI: '05', JUN: '06', JUL: '07', AGO: '08', SET: '09', OUT: '10', NOV: '11', DEZ: '12' };

// Competência da planilha em AAAA-MM. Aceita AAAA-MM, MM/AAAA, mmm/AAAA, data ou data do Excel. Vazio ou inválido → ''.
export function competenciaDaPlanilha(value: unknown): string {
  if (typeof value === 'number') return valorDataExcel(value).match(/^\d{4}-\d{2}/)?.[0] ?? '';
  const s = String(value ?? '').trim();
  if (!s) return '';
  const anoMes = s.match(/^(\d{4})[-/](\d{1,2})$/);
  if (anoMes) return `${anoMes[1]}-${anoMes[2].padStart(2, '0')}`;
  const mesAno = s.match(/^(\d{1,2})[-/](\d{2}|\d{4})$/);
  if (mesAno) return `${mesAno[2].length === 2 ? `20${mesAno[2]}` : mesAno[2]}-${mesAno[1].padStart(2, '0')}`;
  const nomeMes = textoNormalizado(s).match(/^([A-Z]{3})[A-Z]*\s*(?:DE\s*)?(\d{2}|\d{4})$/);
  if (nomeMes && MESES[nomeMes[1]]) return `${nomeMes[2].length === 2 ? `20${nomeMes[2]}` : nomeMes[2]}-${MESES[nomeMes[1]]}`;
  return valorDataExcel(s).match(/^\d{4}-\d{2}(?=-\d{2}$)/)?.[0] ?? '';
}

/** Número com sinal (aceita "R$ -1.234,56", "(1.234,56)", "1234.56", número do Excel). Vazio/inválido → undefined. */
export function numeroComSinal(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  let s = String(value ?? '').trim();
  if (!s) return undefined;
  const negativo = /^\(.*\)$/.test(s) || /^-|-\s*$|^R\$\s*-/.test(s);
  s = s.replace(/[R$\s()]/g, '').replace(/-/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  if (!Number.isFinite(n)) return undefined;
  return negativo ? -n : n;
}

// ---------- Equivalências de nome de conta ----------
// Grafias da coluna Banco (planilhas/extratos) que correspondem a uma conta com outro nome no cadastro.
// Lista única: para incluir outra grafia, acrescente aqui (chave = texto da planilha, valor = nome da conta no cadastro).
// Comparação sem acento, maiúsculas, pontuação ou espaços extras. A conta é procurada na empresa da linha/arquivo.
export const EQUIVALENCIAS_CONTA: Record<string, string> = {
  'CAIXA DINHEIRO': 'Dinheiro',
};

const chaveEquivalencia = (s?: string | null) => textoNormalizado(s);
const EQUIVALENCIAS_NORMALIZADAS = new Map(Object.entries(EQUIVALENCIAS_CONTA).map(([de, para]) => [chaveEquivalencia(de), para]));

/** Nome da conta no cadastro equivalente ao texto da planilha (ex.: "CAIXA DINHEIRO" → "Dinheiro"), se houver. */
export function nomeContaEquivalente(textoBanco?: string | null): string | undefined {
  return EQUIVALENCIAS_NORMALIZADAS.get(chaveEquivalencia(textoBanco));
}
