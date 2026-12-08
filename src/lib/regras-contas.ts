// Regras automáticas de conta da importação de planilhas. Valem para toda importação (não são escolhas da tela).
// Para alterar: edite só esta lista. A comparação do texto da coluna Banco ignora maiúsculas, acentos e espaços extras.
//   - banco: texto da coluna Banco na planilha
//   - conta: nome da conta no cadastro (também comparado sem maiúsculas/acentos/espaços)
//   - daEmpresaDaLinha: true = a conta da empresa da linha (ou a conta "Todas" com esse nome); false = a conta com esse nome
//   - alternativas: nomes aceitos só enquanto a conta principal não existir/estiver inativa (transição)
// Se a conta-alvo não existir (para a empresa da linha), a linha fica pendente e a tela diz qual conta falta.
// Nunca cria conta.
import type { ContaBancaria } from './types';
import { contaDeTodasEmpresas, mesmaEmpresa } from './utils';

export type RegraDeConta = { banco: string; conta: string; daEmpresaDaLinha: boolean; alternativas?: readonly string[] };

export const REGRAS_DE_CONTA: readonly RegraDeConta[] = [
  // PagSeguro: uma conta para todas as empresas (empresa "Todas"); o lançamento fica com a empresa da linha.
  // "PagBank" (as antigas, uma por empresa) só vale enquanto a conta PagSeguro não estiver cadastrada.
  { banco: 'PagSeguro Internet S/A', conta: 'PagSeguro', daEmpresaDaLinha: true, alternativas: ['PagBank'] },
  { banco: 'MODOBANK IBL', conta: 'MODOBANK IBL CONTEUDOS', daEmpresaDaLinha: false },
  { banco: 'MERCADO PAGO', conta: 'Vendas Online', daEmpresaDaLinha: true },
];

/** Sem acento, maiúsculas, espaços simples. */
export function chaveDeNome(texto?: string | null): string {
  return String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
}

export function regraDoBanco(textoBanco?: string | null, regras: readonly RegraDeConta[] = REGRAS_DE_CONTA): RegraDeConta | undefined {
  const k = chaveDeNome(textoBanco);
  return k ? regras.find(r => chaveDeNome(r.banco) === k) : undefined;
}

export type ResultadoRegra =
  | { regra: RegraDeConta; conta: ContaBancaria }
  | { regra: RegraDeConta; conta?: undefined; falta: string };

/** Aplica a regra do banco (se houver): devolve a conta-alvo ativa, ou o que falta no cadastro. Sem regra → undefined. */
export function contaPelaRegra(textoBanco: string, empresa: string | undefined, bancos: ContaBancaria[], regras: readonly RegraDeConta[] = REGRAS_DE_CONTA): ResultadoRegra | undefined {
  const regra = regraDoBanco(textoBanco, regras);
  if (!regra) return undefined;
  const ativasComNome = (nome: string) => (bancos ?? []).filter(b => b?.ativa !== false && chaveDeNome(b.nome) === chaveDeNome(nome));
  let mesmoNome = ativasComNome(regra.conta);
  for (const alt of regra.alternativas ?? []) { if (mesmoNome.length) break; mesmoNome = ativasComNome(alt); }
  if (!regra.daEmpresaDaLinha) {
    if (mesmoNome.length === 1) return { regra, conta: mesmoNome[0] };
    return { regra, falta: mesmoNome.length ? `mais de uma conta "${regra.conta}" no cadastro` : `conta "${regra.conta}" não existe no cadastro` };
  }
  if (!empresa) return { regra, falta: `conta "${regra.conta}": empresa da linha desconhecida` };
  const daEmpresa = mesmoNome.filter(b => contaDeTodasEmpresas(b) || mesmaEmpresa(b.empresaNome, empresa));
  if (daEmpresa.length === 1) return { regra, conta: daEmpresa[0] };
  return { regra, falta: daEmpresa.length ? `mais de uma conta "${regra.conta}" da empresa ${empresa}` : `conta "${regra.conta}" da empresa ${empresa} não existe no cadastro` };
}

// ---------- Linhas "Ficha Sócio" que NÃO geram crédito na ficha ----------
// Avaliadas pelo texto da linha (item e plano), sem maiúsculas/acentos, na ordem abaixo (a primeira que casar vale).
//   - execucao: "APENAS EXECUÇÃO" → só aviso (04/11/2026): a linha segue na Ficha Sócio e credita o sócio escolhido.
//   - reembolso: palavra "REEMBOLSO" ou "CUSTAS" → não é ficha de sócio: despesa normal na conta escolhida (pendente até escolher).
//   - retirada: item/plano começando com "RETIRADA" → só a despesa da empresa; a ficha é debitada pela classificação
//     "Retirada <nome>" do próprio lançamento, sem crédito. Sem sócio identificado → pendente.
export type MotivoSemCredito = 'execucao' | 'reembolso' | 'retirada';

export const REGRAS_FICHA_SEM_CREDITO: readonly { motivo: MotivoSemCredito; teste: (texto: string, inicio: string[]) => boolean; aviso: string }[] = [
  { motivo: 'execucao', teste: t => /\bAPENAS EXECUCAO\b/.test(t), aviso: 'APENAS EXECUÇÃO (aviso): escolha o sócio para creditar a ficha' },
  { motivo: 'reembolso', teste: t => /\b(REEMBOLSO|CUSTAS)\b/.test(t), aviso: 'Reembolso/custas: não é ficha de sócio; escolha a conta destino' },
  { motivo: 'retirada', teste: (_t, inicio) => inicio.some(i => /^RETIRADAS?\b/.test(i)), aviso: 'Retirada: só a despesa da empresa (sem crédito na ficha); indique o sócio' },
];

/** Regra de "sem crédito" para uma linha Ficha Sócio (pelo item e plano). Undefined = linha normal de ficha (gera crédito). */
export function fichaSemCredito(item?: string | null, plano?: string | null) {
  const partes = [item, plano].map(chaveDeNome).filter(Boolean);
  const texto = ` ${partes.join(' | ')} `;
  return REGRAS_FICHA_SEM_CREDITO.find(r => r.teste(texto, partes));
}
