// Planilha de de-para das contas de pagamento do IXC (Sincronização IXC): exportar (uma linha por conta do IXC, com os
// títulos pagos, as empresas, a sugestão automática e o de-para atual) e importar de volta (a "Conta do app" é validada
// contra as contas do app e os valores especiais, com prévia antes de gravar). Sem rede e sem cliente do Supabase.
import type { AbaFormatada, CelulaFormatada } from './xlsx-writer';
import type { XlsxSheetData } from './xlsx-parser';
import { CONTA_IGNORAR, CONTA_NAO_USAR, opcoesContaApp, type AcessoChave, type LinhaContaIxc } from './ixc-sincronizacao';
import { ROTULO_ACESSO, type AcaoPrevia } from './ixc-planos-planilha';

export const ABA_CONTAS = 'Contas IXC';
export const ABA_LISTAS_CONTAS = 'Listas';
export const CABECALHO_CONTAS = ['Acesso', 'Conta IXC (id)', 'Nome no IXC', 'Tipo IXC', 'Títulos pagos', 'Empresas', 'Sugestão do app', 'De-para atual', 'Conta do app'] as const;
/** Valores especiais da "Conta do app" (além do nome de uma conta do app e de "Dinheiro"). */
export const VALORES_ESPECIAIS_CONTA = [CONTA_NAO_USAR, CONTA_IGNORAR] as const;

const norm = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const cmp = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base', numeric: true });

/** Aba "Contas IXC" (uma linha por conta, a coluna "Conta do app" já vem com o de-para atual) e a aba "Listas" com as
 *  opções da coluna (validação de lista). Uma planilha por acesso ou dos dois. */
export function abasContasIxc(acessos: { acesso: AcessoChave; contas: LinhaContaIxc[] }[], opcoes: string[]): AbaFormatada[] {
  const t = (v: string): CelulaFormatada => ({ v, e: 'texto' });
  const linhas = acessos.flatMap(a => a.contas.map(c => ({ acesso: a.acesso, c })))
    .sort((x, y) => y.c.titulosPagos - x.c.titulosPagos || cmp(x.acesso, y.acesso) || cmp(x.c.contaIxc, y.c.contaIxc));
  const corpo: CelulaFormatada[][] = linhas.map(({ acesso, c }) => [
    t(ROTULO_ACESSO[acesso]), t(c.contaIxc), t(c.nomeIxc), t(c.tipoIxc), { v: c.titulosPagos, e: 'normal' }, t(c.empresas.join(', ')), t(c.sugestao),
    t(c.deParaAtual), t(c.deParaAtual || c.sugestao),
  ]);
  const ultima = Math.max(corpo.length, 1) + 1;
  const contas: AbaFormatada = {
    nome: ABA_CONTAS, congelar: 1,
    linhas: [CABECALHO_CONTAS.map(h => ({ v: h, e: 'cabecalho' as const })), ...corpo],
    larguras: [16, 14, 34, 12, 14, 40, 34, 34, 34],
    validacoes: [{ intervalo: `I2:I${ultima}`, lista: `'${ABA_LISTAS_CONTAS}'!$A$2:$A$${Math.max(opcoes.length, 1) + 1}`, erro: 'Escolha uma conta do app, Dinheiro ou um valor especial da lista (aba Listas).' }],
  };
  const listas: AbaFormatada = {
    nome: ABA_LISTAS_CONTAS, congelar: 1,
    linhas: [[{ v: 'Conta do app (opções)', e: 'cabecalho' }], ...opcoes.map(o => [t(o)])],
    larguras: [44],
  };
  return [contas, listas];
}

// ---------- Importar ----------
export type LinhaContaImportada = { linha: number; acessoTexto: string; acesso: AcessoChave | null; contaIxc: string; nomeIxc: string; contaApp: string };
const ACESSO_PELO_TEXTO = (v: string): AcessoChave | null => {
  const n = norm(v).replace(/[^A-Z]/g, '');
  if (n === 'IBLNETPARA' || n === 'IBL') return 'ibl';
  if (n === 'MLNET' || n === 'ML') return 'mlnet';
  return null;
};
/** Lê a aba "Contas IXC" (ou a primeira com as colunas "Conta IXC (id)" e "Conta do app"). */
export function lerPlanilhaContas(abas: XlsxSheetData[]): { linhas: LinhaContaImportada[]; erro?: string } {
  const temColuna = (a: XlsxSheetData) => a.cabecalhos.some(h => norm(h) === norm('Conta IXC (id)'));
  const aba = abas.find(a => norm(a.nome) === norm(ABA_CONTAS) && temColuna(a)) ?? abas.find(temColuna);
  if (!aba) return { linhas: [], erro: 'Planilha sem a aba "Contas IXC" (coluna "Conta IXC (id)"). Use a planilha exportada por esta tela.' };
  const col = (nome: string) => aba.cabecalhos.find(h => norm(h) === norm(nome));
  const [cA, cId, cNome, cApp] = [col('Acesso'), col('Conta IXC (id)'), col('Nome no IXC'), col('Conta do app')];
  if (!cA || !cId || !cApp) return { linhas: [], erro: 'Faltam colunas na aba "Contas IXC" (Acesso, Conta IXC (id), Conta do app).' };
  const txt = (v: unknown) => (typeof v === 'number' ? String(v) : String(v ?? '').trim());
  return {
    linhas: aba.linhas.filter(r => txt(r[cId]) || txt(r[cA])).map(r => ({
      linha: Number(r.__LINHA) || 0, acessoTexto: txt(r[cA]), acesso: ACESSO_PELO_TEXTO(txt(r[cA])), contaIxc: txt(r[cId]).replace(/\.0+$/, ''),
      nomeIxc: cNome ? txt(r[cNome]) : '', contaApp: txt(r[cApp]),
    })),
  };
}

export type ItemPreviaConta = { linha: number; acesso: AcessoChave | null; contaIxc: string; acao: AcaoPrevia; motivo?: string; antes: string | null; depois: string | null };

/** Prévia da importação: cada linha validada contra as opções (grafia do app) e comparada com o de-para atual. Linha sem
 *  "Conta do app": ignorada (o de-para atual fica). */
export function previaDeParaContas(linhas: LinhaContaImportada[], atual: Partial<Record<AcessoChave, Map<string, string>>>, opcoes: string[]): ItemPreviaConta[] {
  const vistos = new Set<string>();
  return linhas.map(l => {
    const base = { linha: l.linha, acesso: l.acesso, contaIxc: l.contaIxc };
    const antes = (l.acesso && atual[l.acesso]?.get(l.contaIxc)) || null;
    const invalida = (motivo: string): ItemPreviaConta => ({ ...base, acao: 'invalida', motivo, antes, depois: null });
    if (!l.acesso) return invalida(`acesso "${l.acessoTexto || '(vazio)'}" desconhecido (use IBL / NET PARA ou ML NET)`);
    if (!/^\d{1,11}$/.test(l.contaIxc)) return invalida(`id da conta "${l.contaIxc || '(vazio)'}" inválido`);
    const chave = `${l.acesso}:${l.contaIxc}`;
    if (vistos.has(chave)) return invalida('linha repetida (mesmo acesso e id da conta)');
    vistos.add(chave);
    if (!l.contaApp) return { ...base, acao: 'ignorada', antes, depois: null };
    const opcao = opcoes.find(o => norm(o) === norm(l.contaApp));
    if (!opcao) return invalida(`"${l.contaApp}" não é conta do app, Dinheiro nem valor especial`);
    const acao: AcaoPrevia = !antes ? 'novo' : antes === opcao ? 'igual' : 'alterar';
    return { ...base, acao, antes, depois: opcao };
  });
}
