// Classification engine - ported from conciliador_extratos_Final.py
import { empresaDaConta } from './utils';

const mapFiliais: Record<string, [string, string]> = {
  '26809-7': ['Augusto Correa', 'AUGUSTO CORREA / 26809-7'],
  '37238-2': ['Ulianopolis', 'ULIANOPOLIS / 37238-2'],
  '38370-8': ['Bragança', 'BRAGANÇA / 38370-8'],
  '40979-0': ['Itinga', 'ITINGA / 40979-0'],
  '301-8': ['Itinga', 'ITINGA / 301-8'],
  '32334-9': ['Castanhal', 'CASTANHAL / 32334-9'],
  '37212-9': ['Novo Repartimento', 'NOVO REP. / 37212-9'],
  '29270-2': ['Dom Eliseu', 'DOM ELISEU / 29270-2'],
  '29305-9': ['Tucurui', 'TUCURUI / 29305-9'],
  '38827-0': ['Salinopolis', 'ATALAIA / 38827-0'],
  '40983-9': ['Imperatriz', 'IMPERATRIZ / 40983-9'],
  '38356-2': ['Balsas', 'BALSAS / 38356-2'],
  '40382-2': ['Caxias', 'CAXIAS / 40382-2'],
  '21754-9': ['Açailândia', 'AÇAILÂNDIA / 21754-9'],
  '43814-6': ['Açailândia', 'GARANTIA / 43814-6'],
  '28463-7': ['Marabá', 'MARABÁ / 28463-7'],
  '25660-9': ['Igarape-Açu', 'IGARAPE-AÇU / 25660-9'],
  '24865-7': ['Barcarena', 'BARCARENA / 24865-7'],
  '23280-7': ['Santa Ines', 'SANTA INÊS / 23280-7'],
  '28397-5': ['Santa Izabel', 'SANTA IZABEL / 28397-5'],
  '26788-0': ['Marituba', 'MARITUBA / 26788-0'],
  '28675-3': ['Benevides', 'BENEVIDES / 28675-3'],
  '28672-9': ['Santa Maria', 'SANTA MARIA / 28672-9'],
  '24863-0': ['Abaetetuba', 'ABAETETUBA / 24863-0'],
  // Titular no banco: NORTE EDITORIAL; no app a conta é da RA (EMPRESA_POR_CONTA) e a filial é Açailândia.
  '356-5': ['Açailândia', 'NORTE EDITORIAL / 356-5'],
  '28679-6': ['São Miguel', 'SÃO MIGUEL / 28679-6'],
  '32441-8': ['Capanema', 'CAPANEMA / 32441-8'],
  '39375-4': ['Capitão poço', 'CAPITÃO POÇO / 39375-4'],
  '24278-0': ['Rondon', 'RONDON / 24278-0'],
  '14455-0': ['Paragominas (IBL)', 'PARAGOMINAS (IBL) / 14455-0'],
  '5153-5': ['Imperatriz (IBL)', 'IMPERATRIZ / 5153-5'],
  '24703-0': ['Tailândia', 'TAILÂNDIA / 24703-0'],
  '101-5': ['Mãe do Rio', 'MÃE DO RIO / 101-5'],
  '26497-0': ['Paragominas (NET PARA)', 'PARAGOMINAS (NET PARA) / 26497-0'],
  '26517-9': ['Paragominas (ER DE ABREU)', 'PARAGOMINAS (ER DE ABREU) / 26517-9'],
};

const empresasGrupo = ['RA TELECOM', 'RA TELECOMUNICACOES', 'FIBRA X', 'M L NET', 'ML NET', 'M2', 'V E SERVICOS', 'VE SERVICOS', 'LA TELECOM', 'H3', 'ATALAIA', 'IBL', 'NOVA FIBRA', 'OLIVEIRA ABREU', 'NET PARA', 'ER DE ABREU'];

function removeAccents(str: string): string {
  return str.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function detectarFilial(contaNum: string): [string, string] {
  return mapFiliais[contaNum] ?? ['Geral', `Conta ${contaNum}`];
}

/** Contas de cartão da RA: PIX recebido da RA TELECOMUNICACOES nessas contas é venda de cartão. */
export const CONTAS_CARTAO_RA = ['21754-9', '43814-6', '28463-7', '25660-9', '24865-7', '23280-7', '28397-5', '26788-0', '28675-3', '28672-9', '24863-0', '28679-6'];

const escapar = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const temPalavra = (txt: string, p: string) => new RegExp(`(^|[^A-Z0-9])${escapar(p)}([^A-Z0-9]|$)`).test(txt);
const temEmpresaDoGrupo = (txt: string) => empresasGrupo.some(e => temPalavra(txt, e)) || temRazaoDoGrupo(txt);
const ehPix = (txt: string) => /\bPIX (RECEBIDO )?REM\b/.test(txt) || /\bPIX RECEBIDO\b/.test(txt);
/** Bandeiras/adquirentes como palavra inteira ("PELO BENEFICIARIO" não é ELO). */
/** "QR CODE" em qualquer forma ("PIX QR CODE", "QR CODE", "QRCODE", "QR-CODE"). */
const ehCartao = (txt: string) => /QR[ -]?CODE|LIQ\. ?CIELO|VENDA CARTAO/.test(txt) || ['CIELO', 'HIPERCARD', 'VISA', 'MASTER', 'ELO'].some(p => temPalavra(txt, p));
const numeroDaConta = (conta: string) => (String(conta ?? '').match(/\d{1,6}-\d/) ?? [''])[0];

// ---------- Remetente/favorecido que é a própria empresa da conta (transferência entre contas da mesma empresa) ----------
// Razões sociais do grupo por empresa (códigos de EMPRESA_POR_CONTA). A conta NORTE EDITORIAL / 356-5 tem como titular a
// NORTE EDITORIAL, mas no app é da RA: NORTE EDITORIAL conta como RA.
export const RAZOES_POR_EMPRESA: Record<string, string[]> = {
  RA: ['RA TELECOMUNICACOES', 'RA TELECOM', 'NORTE EDITORIAL'],
  LA: ['LA TELECOM', 'LA TELECOMUNICACOES'],
  M2: ['M2'],
  VE: ['V E SERVICOS', 'VE SERVICOS'],
  H3: ['H3'],
  ATALAIA: ['ATALAIA'],
  'IBL NET': ['IBL', 'IBL BANDA LARGA'],
  OLIVEIRA: ['OLIVEIRA ABREU'],
  'ML NET': ['M L NET', 'ML NET', 'M L NET SERVICOS'],
  'NET PARA': ['NET PARA'],
};
const SUFIXOS = ['LTDA', 'ME', 'EPP', 'EIRELI', 'S A', 'SA'];
/** Tamanho mínimo do nome truncado pelo banco ("RA TELECOMUNICACOES L"), para não confundir com nomes curtos. */
const MINIMO_TRUNCADO = 10;
const normalizarNome = (t: string) => removeAccents(t.toUpperCase()).replace(/[^A-Z0-9]+/g, ' ').trim();

/** Nome do remetente/favorecido no histórico ("PIX RECEBIDO REM: RA TELECOMUNICACOES L 09/11" → "RA TELECOMUNICACOES L"). */
export function nomeDaContraparte(txt: string): string | undefined {
  const m = txt.match(/\b(?:REM|DES|DEST|FAV|FAVORECIDO|DESTINATARIO|REMETENTE)\s*[:.]\s*(.+)$/);
  if (!m) return undefined;
  const nome = normalizarNome(m[1]!.replace(/\s+\d{2}\/\d{2}(\/\d{2,4})?\b.*$/, ''));
  return nome || undefined;
}

/** O nome é desta razão social? Nome completo (com ou sem sufixo) ou truncado pelo banco: começo da razão social (com
 *  LTDA/ME/S.A. opcionais), com pelo menos duas palavras e MINIMO_TRUNCADO letras. */
export function ehRazaoSocial(nome: string, razao: string): boolean {
  const r = normalizarNome(razao); const n = normalizarNome(nome);
  if (!n || !r) return false;
  if (n === r || n.startsWith(`${r} `)) return true;
  if (n.length < MINIMO_TRUNCADO || !n.includes(' ')) return false;
  return [r, ...SUFIXOS.map(s => `${r} ${s}`)].some(c => c.startsWith(n));
}

/** Razão social do grupo no histórico, completa ou truncada pelo banco ("TRANSF CC PARA CC PJ LA TELECOMUNICACOES LTDA",
 *  "... LA TELECOMUNICACOES L"): alguma palavra do histórico começa uma razão (ehRazaoSocial, com o restante do texto). */
function temRazaoDoGrupo(txt: string): boolean {
  const palavras = normalizarNome(txt).split(' ').filter(Boolean);
  const razoes = Object.values(RAZOES_POR_EMPRESA).flat();
  return palavras.some((_, i) => { const resto = palavras.slice(i).join(' '); return razoes.some(r => ehRazaoSocial(resto, r)); });
}

/** Empresa do grupo pelo nome do titular do extrato ("RA TELECOMUNICACOES LTDA." → RA); undefined se não for de nenhuma. */
export function empresaDoTitular(nome: string): string | undefined {
  const n = normalizarNome(nome);
  if (!n) return undefined;
  return Object.entries(RAZOES_POR_EMPRESA).find(([, razoes]) => razoes.some(r => ehRazaoSocial(n, r)))?.[0];
}

/** Empresa do grupo (código de EMPRESA_POR_CONTA) do remetente/favorecido do histórico, se for uma. */
export function empresaDaContraparte(txt: string): string | undefined {
  const nome = nomeDaContraparte(txt);
  if (!nome) return undefined;
  return Object.entries(RAZOES_POR_EMPRESA).find(([, razoes]) => razoes.some(r => ehRazaoSocial(nome, r)))?.[0];
}

/** Remetente/favorecido é a mesma empresa da conta do extrato (ex.: RA TELECOMUNICACOES ou NORTE EDITORIAL → conta da RA). */
const contraparteDaMesmaEmpresa = (txt: string, contaDetectada: string) => {
  const daConta = empresaDaConta(contaDetectada);
  return !!daConta && empresaDaContraparte(txt) === daConta;
};

const TRANSFERENCIA_C = { classificacao: 'REPASSES ( C )', planoContas: 'Transferencias bancarias entre filiais' };
const TRANSFERENCIA_D = { classificacao: 'REPASSES ( D )', planoContas: 'Transferencias bancarias entre filiais' };

/** Pix da própria empresa da conta (ex.: ML NET recebendo "PIX RECEBIDO REM: M L NET..." na conta Capanema): abaixo deste
 *  valor é pagamento de cliente pela cobrança Pix (RECEITAS · Pix); a partir dele, transferência entre contas do grupo.
 *  Histórico da conta Capanema: Pix de clientes até R$ 241, transferências a partir de R$ 507. */
export const LIMITE_PIX_PROPRIA_EMPRESA = 500;
/** Empresas cujo Pix recebido da própria empresa (abaixo do limite) é Pix; nas demais empresas é Cartão. */
export const EMPRESAS_PIX_PROPRIA_EMPRESA: readonly string[] = ['ML NET'];

/** Classifica uma linha do extrato. `valor` (opcional, em reais, sinal indiferente) só afeta o Pix da própria empresa. */
export function classificarMovimento(historico: string, fluxo: 'ENTRADA' | 'SAÍDA', contaDetectada: string, valor?: number): { classificacao: string; planoContas: string; centroCusto: string } {
  const txt = removeAccents(String(historico ?? '').toUpperCase()).replace(/\s+/g, ' ');
  const centroCusto = '';
  const entrada = fluxo === 'ENTRADA';
  const r = (c: { classificacao: string; planoContas: string }) => ({ ...c, centroCusto });

  // Transferências entre contas do grupo (entrada ou saída, qualquer conta).
  if (/TRANSF\.? ?MMA\.? ?TITULARIDADE/.test(txt)) return r(entrada ? TRANSFERENCIA_C : TRANSFERENCIA_D);
  // "TRANSF CC PARA CC" + empresa do grupo (inclusive "PJ RA TELECOMUNICACOES ... SALDO CARTAO"): repasse, nunca cartão.
  if (/TRANSF CC PARA CC/.test(txt) && temEmpresaDoGrupo(txt)) return r(entrada ? TRANSFERENCIA_C : TRANSFERENCIA_D);
  // "TRANSF.EXCEDENTE GARANTIA" na saída: REPASSES ( D ) (na entrada continua REPASSES ( C ), regra 1 abaixo).
  if (!entrada && /TRANSF\.? ?EXCEDENTE GARANTIA/.test(txt)) return r(TRANSFERENCIA_D);
  // "TRANSF DA PARA INOVACOES" na entrada: REPASSES ( C ).
  if (entrada && /TRANSF DA PARA INOVACOES/.test(txt)) return r(TRANSFERENCIA_C);
  // "NET PARA" (transferência com a NET PARA, com ou sem TED/TRANSF no histórico): entrada REPASSES ( C ), saída REPASSES ( D ).
  if (temPalavra(txt, 'NET PARA')) return r(entrada ? TRANSFERENCIA_C : TRANSFERENCIA_D);

  if (entrada) {
    // 1. Excedente de garantia
    if (/TRANSF\.? ?EXCEDENTE/.test(txt)) return r(TRANSFERENCIA_C);
    // Cartão (CIELO, QR CODE, bandeiras) ANTES de qualquer regra de Pix, inclusive V E SERVICOS e RA TELECOMUNICACOES:
    // "PIX ... RA TELECOMUNICACOES ... CIELO" numa conta que não é de cartão é Cartão, não Vendas Online.
    if (ehCartao(txt)) return r({ classificacao: 'RECEITAS', planoContas: 'Cartão' });
    // Pix de OUTRA empresa do grupo (razão social, inclusive as abreviações do banco) a partir do limite: transferência
    // entre filiais. Abaixo do limite segue a regra atual (VE: Cartão; demais: Pix). Antes da regra da V E SERVICOS.
    if (ehPix(txt) && valor !== undefined && Math.abs(valor) >= LIMITE_PIX_PROPRIA_EMPRESA && empresaDaContraparte(txt)) return r(TRANSFERENCIA_C);
    // 2. PIX da V E SERVICOS: cartão (sem o bloqueio de empresas do grupo)
    if (ehPix(txt) && (temPalavra(txt, 'V E SERVICOS') || temPalavra(txt, 'VE SERVICOS'))) return r({ classificacao: 'RECEITAS', planoContas: 'Cartão' });
    // Remetente = a própria empresa da conta (nome completo ou truncado pelo banco): transferência entre contas da mesma
    // empresa, antes de Vendas Online/Pix. Exceção: Pix de cliente abaixo do limite (cobrança Pix da própria empresa):
    // Pix na ML NET, Cartão nas demais empresas; a partir do limite, transferência.
    if (contraparteDaMesmaEmpresa(txt, contaDetectada)) {
      if (ehPix(txt) && valor !== undefined) {
        if (Math.abs(valor) >= LIMITE_PIX_PROPRIA_EMPRESA) return r(TRANSFERENCIA_C);
        const empresa = empresaDaConta(contaDetectada) ?? '';
        return r({ classificacao: 'RECEITAS', planoContas: EMPRESAS_PIX_PROPRIA_EMPRESA.includes(empresa) ? 'Pix' : 'Cartão' });
      }
      // Demais casos: nas contas de cartão da RA, o que não é Pix segue as regras de cartão abaixo.
      if (!CONTAS_CARTAO_RA.includes(numeroDaConta(contaDetectada))) return r(TRANSFERENCIA_C);
    }
  }

  // Favorecido = a própria empresa da conta: transferência entre contas da mesma empresa.
  if (!entrada && contraparteDaMesmaEmpresa(txt, contaDetectada)) return r(TRANSFERENCIA_D);

  // Tarifas (saída)
  if (!entrada && (/\bTAR\.?\s+COMANDADA\s+COBRANCA\b/.test(txt) || ['CIELO', 'TARIFA', 'TED INTERNET', 'IOF S/ UTILIZACAO', 'LIQUIDACAO QRCODE PIX'].some(k => txt.includes(k)))) {
    return r({ classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias' });
  }

  // 4. Bloqueio intercompany: só TED e TRANSF entre empresas do grupo
  if (/\b(TED|TRANSF)/.test(txt) && temEmpresaDoGrupo(txt)) return r(entrada ? TRANSFERENCIA_C : TRANSFERENCIA_D);

  if (!entrada) return { classificacao: '', planoContas: '', centroCusto };

  // Receitas (entrada). Cartão (adquirentes e bandeiras: CIELO, QR CODE, HIPERCARD, VISA, MASTER, ELO) ANTES do Pix:
  // "PIX RECEBIDO REM: CIELO..." e "PIX QR CODE..." são Cartão.
  if (ehCartao(txt)) return r({ classificacao: 'RECEITAS', planoContas: 'Cartão' });
  if (['PIX REM', 'PIX RECEBIDO', 'DEP CHEQUE', 'DEPOSITO CHEQUE'].some(k => txt.includes(k))) return r({ classificacao: 'RECEITAS', planoContas: 'Pix' });
  // TED de cliente (TED-TRANSF ELET DISPON) é Pix. Cartão (acima) e TED de empresa do grupo (REPASSES ( C ), regra 4) já
  // saíram antes.
  if (txt.includes('TED-TRANSF ELET DISPON')) return r({ classificacao: 'RECEITAS', planoContas: 'Pix' });
  if (['DEP DINHEIRO', 'DEP.DINHEIRO', 'DEP CORBAN', 'DEPOSITO'].some(k => txt.includes(k))) return r({ classificacao: 'RECEITAS', planoContas: 'Depósitos' });
  if (txt.includes('LIQUIDACAO')) return r({ classificacao: 'RECEITAS', planoContas: 'Retorno' });
  if (txt.includes('RENTAB')) return r({ classificacao: 'RECEITAS', planoContas: 'Outras Receitas' });
  return { classificacao: '', planoContas: '', centroCusto };
}

export { mapFiliais, empresasGrupo };
