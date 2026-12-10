// Razão social (nome completo) e CNPJ das empresas: campos `razaoSocial` e `cnpj` do registro de catalogos (tipo 'empresas').
// O apelido (`nome`) é a CHAVE usada em importações SISGP/IXC, exportação, fechamento, mapa de contas, classificador e
// grupos de acesso: esta lógica nunca o altera. Demais campos de `dados` são preservados (merge com a leitura do banco).
// Gravação: só administrador (RLS "Admin insere/altera catálogos"). Cada alteração gera uma linha em `auditoria`.
import { supabase } from '@/integrations/supabase/client';
import { mesmoDado } from './igualdade-dados';

export const TIPO_CADASTRO_EMPRESA = 'empresas';

export type CadastroEmpresa = { nome: string; razaoSocial?: string; cnpj?: string };
export type CamposEmpresa = { razaoSocial: string; cnpj: string };
export type ResultadoSalvarEmpresa = CamposEmpresa & {
  /** false se nada mudou (nenhuma gravação). */
  alterado: boolean;
  /** false se a alteração foi gravada mas a linha de auditoria não pôde ser registrada. */
  auditoriaOk: boolean;
};

/** Cópia do cadastro carregado (a carga inicial a mantém). É o que `razaoSocialDaEmpresa` consulta por padrão. */
let cadastroAtual: CadastroEmpresa[] = [];
export function definirCadastroEmpresas(lista: CadastroEmpresa[]): void { cadastroAtual = lista ?? []; }

/** Linha do catálogo que não é empresa real (ex.: "TODAS"): aparece na tela sem edição. */
export function ehLinhaSemEmpresa(apelido: string): boolean { return apelido.trim().toUpperCase() === 'TODAS'; }

/** Razão social da empresa; se não houver (ou estiver vazia), o próprio apelido. */
export function razaoSocialDaEmpresa(apelido: string, lista: CadastroEmpresa[] = cadastroAtual): string {
  const razao = lista.find(e => e.nome === apelido)?.razaoSocial;
  return typeof razao === 'string' && razao.trim() ? razao.trim() : apelido;
}

/** CNPJ opcional: vazio, ou com os 14 dígitos (com ou sem pontuação). */
export function cnpjValido(cnpj: string): boolean {
  const t = cnpj.trim();
  return t === '' || t.replace(/\D/g, '').length === 14;
}

/** Grava razão social e CNPJ de uma empresa, pelo apelido. Não grava nada se os valores não mudaram. */
export async function salvarCadastroEmpresa(apelido: string, campos: CamposEmpresa): Promise<ResultadoSalvarEmpresa> {
  if (ehLinhaSemEmpresa(apelido)) throw new Error('Esta linha não é uma empresa e não pode ser editada.');
  const depois: CamposEmpresa = { razaoSocial: campos.razaoSocial.trim(), cnpj: campos.cnpj.trim() };
  if (!cnpjValido(depois.cnpj)) throw new Error('CNPJ inválido: informe os 14 dígitos ou deixe em branco.');

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Sessão expirada. Entre de novo para salvar.');

  const { data: linhas, error: erroLer } = await (supabase.from('catalogos') as any)
    .select('id, dados').eq('tipo', TIPO_CADASTRO_EMPRESA).eq('dados->>nome', apelido);
  if (erroLer) throw new Error(erroLer.message);
  if (!linhas || linhas.length !== 1) throw new Error(`Empresa "${apelido}" não encontrada no cadastro (${linhas?.length ?? 0} registros).`);

  const linha = linhas[0] as { id: number; dados: Record<string, unknown> };
  const dadosAtuais = linha.dados ?? {};
  const antes: CamposEmpresa = { razaoSocial: String(dadosAtuais.razaoSocial ?? ''), cnpj: String(dadosAtuais.cnpj ?? '') };
  if (mesmoDado(antes, depois)) return { ...depois, alterado: false, auditoriaOk: true };

  // Mescla com a leitura acima: só razaoSocial e cnpj mudam; `nome` e os demais campos ficam como estão.
  const { error: erroGravar } = await (supabase.from('catalogos') as any)
    .update({ dados: { ...dadosAtuais, razaoSocial: depois.razaoSocial, cnpj: depois.cnpj } }).eq('id', linha.id);
  if (erroGravar) throw new Error(erroGravar.message);

  const alterados = (Object.keys(depois) as (keyof CamposEmpresa)[]).filter(c => antes[c] !== depois[c]);
  const soAntes = Object.fromEntries(alterados.map(c => [c, antes[c]]));
  const soDepois = Object.fromEntries(alterados.map(c => [c, depois[c]]));
  // A alteração já está gravada: se a auditoria falhar, a razão social fica salva e o resultado avisa.
  try {
    // Import sob demanda: a store carrega este módulo na partida e não precisa do código de servidor.
    const { registrarAuditoriaEmpresa } = await import('./empresas-cadastro.functions');
    await registrarAuditoriaEmpresa({ data: { registroId: String(linha.id), apelido, antes: soAntes, depois: soDepois } });
    return { ...depois, alterado: true, auditoriaOk: true };
  } catch (e) {
    console.warn('Auditoria do cadastro de empresa não gravada:', e instanceof Error ? e.message : e);
    return { ...depois, alterado: true, auditoriaOk: false };
  }
}
