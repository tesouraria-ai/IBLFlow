// Controle de acesso por grupos de empresas (Analista 1, Analista 2, Analista 3, Todas).
// - Empresas liberadas = união dos grupos ativos do usuário cujo vínculo não venceu (valido_ate nulo ou no futuro).
// - Grupo "Todas": todas as empresas, inclusive futuras (não tem lista). Admin: tudo.
// - Sem grupo ativo: sem acesso a empresas (Fichas e Retiradas continuam visíveis para todos os autenticados).
// - O prazo vence sozinho: valido_ate é uma DATA e vale até o fim desse dia (mesma regra de acesso_ativo e
//   empresa_liberada no banco: valido_ate >= current_date). O app recalcula de minuto em minuto, enquanto aberto.
// Neste passo o filtro é feito no app (o RLS de movimentos não muda).
import { supabase } from '@/integrations/supabase/client';
import { contaDeTodasEmpresas, grupoCanonico, mesmaEmpresa } from './utils';

export const GRUPOS_FIXOS = ['Analista 1', 'Analista 2', 'Analista 3', 'Todas'] as const;
export const GRUPO_TODAS = 'Todas';
export const DIAS_AVISO_VENCIMENTO = 7;

export type GrupoAcesso = { id: number; nome: string; empresas: string[]; ativo: boolean };
export type Vinculo = { userId: string; grupoId: number; validoAte: string | null; concedidoPor?: string | null };
export type Acesso = {
  /** Admin ou grupo "Todas" (ou controle não configurado): sem restrição. */
  todas: boolean;
  /** Empresas liberadas (vazio quando todas = true). */
  empresas: string[];
  semAcesso: boolean;
  gruposAtivos: string[];
  /** Vencimento mais próximo (data AAAA-MM-DD) entre os vínculos ativos com prazo (acesso temporário). */
  expiraEm: string | null;
  /** Acesso temporário que vence em até 7 dias. */
  vencendo: boolean;
  /** Controle de acesso não configurado no banco (tabelas ausentes): o app mantém o acesso completo e avisa o admin. */
  naoConfigurado?: boolean;
};

const DIA_MS = 86_400_000;
const nomeDaEmpresa = (e: string) => grupoCanonico(e) ?? e.trim();

const dataLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Último instante em que o vínculo vale: fim do dia de valido_ate (data AAAA-MM-DD). */
export function fimDoPrazo(validoAte: string): Date | null {
  const m = String(validoAte).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999) : null;
}
export function vinculoValido(v: Pick<Vinculo, 'validoAte'>, agora: Date = new Date()): boolean {
  if (!v.validoAte) return true;
  const dia = String(v.validoAte).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(dia) && dia >= dataLocal(agora);
}

/** Acesso do usuário a partir dos grupos e vínculos (função pura; usada no app e nos testes). */
/** Leitura por empresa: Administrador e Aprovador veem todas as empresas; os demais, as dos grupos ativos. (A escrita
 *  por empresa continua com as regras do banco.) */
export function calcularAcesso(params: { isAdmin: boolean; aprovador?: boolean; grupos: GrupoAcesso[]; vinculos: Vinculo[]; userId?: string | null; agora?: Date }): Acesso {
  const agora = params.agora ?? new Date();
  if (params.isAdmin) return { todas: true, empresas: [], semAcesso: false, gruposAtivos: ['Administrador'], expiraEm: null, vencendo: false };
  if (params.aprovador) return { todas: true, empresas: [], semAcesso: false, gruposAtivos: ['Aprovador'], expiraEm: null, vencendo: false };
  const porId = new Map(params.grupos.map(g => [g.id, g]));
  const ativos = params.vinculos
    .filter(v => !params.userId || v.userId === params.userId)
    .map(v => ({ v, g: porId.get(v.grupoId) }))
    .filter((x): x is { v: Vinculo; g: GrupoAcesso } => !!x.g && x.g.ativo && vinculoValido(x.v, agora));
  const todas = ativos.some(x => x.g.nome === GRUPO_TODAS);
  const empresas: string[] = [];
  if (!todas) for (const { g } of ativos) for (const e of g.empresas ?? []) {
    if (e && !empresas.some(x => mesmaEmpresa(x, e))) empresas.push(nomeDaEmpresa(e));
  }
  empresas.sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const prazos = ativos.map(x => x.v.validoAte && String(x.v.validoAte).slice(0, 10)).filter((d): d is string => !!d).sort();
  const expiraEm = prazos[0] ?? null;
  const fim = expiraEm ? fimDoPrazo(expiraEm) : null;
  const vencendo = !!fim && fim.getTime() - agora.getTime() <= DIAS_AVISO_VENCIMENTO * DIA_MS;
  return { todas, empresas: todas ? [] : empresas, semAcesso: !todas && empresas.length === 0, gruposAtivos: ativos.map(x => x.g.nome), expiraEm, vencendo };
}

/** Lista para o filtro central (utils.definirEmpresasLiberadas): null = sem restrição. */
export const restricaoDoAcesso = (a: Acesso): string[] | null => (a.todas ? null : a.empresas);

export function empresaLiberada(a: Acesso, empresa?: string | null): boolean {
  return a.todas || (!!empresa && a.empresas.some(e => mesmaEmpresa(e, empresa)));
}

/** Empresas do seletor do topo: só as liberadas (todas, se o acesso for total). */
export function empresasVisiveis<T extends { nome?: string } | string>(a: Acesso, empresas: T[]): T[] {
  if (a.todas) return empresas;
  return empresas.filter(e => empresaLiberada(a, typeof e === 'string' ? e : e?.nome));
}

/** Empresa escolhida válida para o usuário; senão "Todas" (as liberadas) ou a primeira liberada. */
export function empresaPermitida(a: Acesso, escolhida: string | undefined, disponiveis: string[]): string {
  if (!escolhida || escolhida === 'Todas') return 'Todas';
  if (empresaLiberada(a, escolhida)) return escolhida;
  return disponiveis.find(e => empresaLiberada(a, e)) ?? 'Todas';
}

/** Conta visível: conta "Todas" (Dinheiro, Ficha Sócio) para quem tem ao menos uma empresa; demais, pela empresa da conta. */
export function contaVisivel(a: Acesso, conta: { empresaNome?: string | null }): boolean {
  if (a.todas) return true;
  if (contaDeTodasEmpresas(conta)) return !a.semAcesso;
  return empresaLiberada(a, conta.empresaNome);
}

export const ACESSO_TOTAL: Acesso = { todas: true, empresas: [], semAcesso: false, gruposAtivos: [], expiraEm: null, vencendo: false };

// ---------- Banco ----------
const tabela = (nome: string) => (supabase.from(nome as any) as any);
const tabelaAusente = (e: any) => ['42P01', 'PGRST205', 'PGRST202', '42883'].includes(String(e?.code ?? '')) || /does not exist|could not find/i.test(String(e?.message ?? ''));

const paraGrupo = (r: any): GrupoAcesso => ({ id: Number(r.id), nome: String(r.nome ?? ''), empresas: Array.isArray(r.empresas) ? r.empresas.map(String) : [], ativo: r.ativo !== false });
const paraVinculo = (r: any): Vinculo => ({ userId: String(r.user_id), grupoId: Number(r.grupo_id), validoAte: r.valido_ate ? String(r.valido_ate).slice(0, 10) : null, concedidoPor: r.concedido_por ?? null });

/** Grupos e vínculos visíveis para quem chama (o RLS devolve só os próprios vínculos para não-admin). */
export async function carregarGruposEVinculos(): Promise<{ grupos: GrupoAcesso[]; vinculos: Vinculo[]; naoConfigurado: boolean }> {
  const [g, v] = await Promise.all([tabela('grupos_acesso').select('*').order('id'), tabela('usuarios_grupos').select('*')]);
  if ((g.error && tabelaAusente(g.error)) || (v.error && tabelaAusente(v.error))) return { grupos: [], vinculos: [], naoConfigurado: true };
  if (g.error || v.error) throw g.error || v.error;
  return { grupos: (g.data ?? []).map(paraGrupo), vinculos: (v.data ?? []).map(paraVinculo), naoConfigurado: false };
}

/** Acesso do usuário logado. Controle ainda não criado no banco → acesso completo (como antes) com aviso. */
export async function carregarAcessoDoUsuario(userId: string, isAdmin: boolean, agora: Date = new Date()): Promise<Acesso> {
  if (isAdmin) return calcularAcesso({ isAdmin: true, grupos: [], vinculos: [] });
  const { grupos, vinculos, naoConfigurado } = await carregarGruposEVinculos();
  if (naoConfigurado) return { ...ACESSO_TOTAL, naoConfigurado: true };
  return calcularAcesso({ isAdmin: false, grupos, vinculos, userId, agora });
}

export class SemPermissaoAcesso extends Error { constructor() { super('Somente o administrador pode alterar acessos.'); } }
const exigirAdmin = (isAdmin: boolean) => { if (!isAdmin) throw new SemPermissaoAcesso(); };

export type UsuarioAcesso = { id: string; nome: string; email: string; telefone: string; admin: boolean };

/** Usuários para a tela Acessos (admin): RPC listar_usuarios_acesso (SECURITY DEFINER, checa admin; SQL em
 *  supabase/migrations/20261110090200_listar_usuarios_acesso.sql, pendente de aprovação). Enquanto a RPC não existir no
 *  banco, usa a função de servidor já existente (listarUsuarios, também só admin, com a chave de serviço no servidor). */
export async function listarUsuariosAcesso(isAdmin: boolean, reserva?: () => Promise<UsuarioAcesso[]>): Promise<UsuarioAcesso[]> {
  exigirAdmin(isAdmin);
  const { data, error } = await (supabase.rpc as any)('listar_usuarios_acesso');
  if (error) {
    if (tabelaAusente(error) && reserva) return reserva();
    throw error;
  }
  return (data ?? []).map((u: any) => ({ id: String(u.id), nome: u.nome ?? '', email: u.email ?? '', telefone: u.telefone ?? '', admin: !!u.admin }));
}

export async function salvarEmpresasDoGrupo(grupo: GrupoAcesso, empresas: string[], isAdmin: boolean) {
  exigirAdmin(isAdmin);
  if (grupo.nome === GRUPO_TODAS) throw new Error('O grupo "Todas" não tem lista: dá acesso a todas as empresas.');
  const lista = [...new Set(empresas.map(nomeDaEmpresa).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const { error } = await tabela('grupos_acesso').update({ empresas: lista }).eq('id', grupo.id);
  if (error) throw error;
}

/** valido_ate é uma data (AAAA-MM-DD), opcional: o grupo vale até o fim desse dia. */
export async function atribuirGrupo(userId: string, grupoId: number, validoAte: string | null, isAdmin: boolean) {
  exigirAdmin(isAdmin);
  if (validoAte && !/^\d{4}-\d{2}-\d{2}$/.test(validoAte)) throw new Error('Prazo inválido: use uma data.');
  const { data: u } = await supabase.auth.getUser();
  const { error } = await tabela('usuarios_grupos').upsert(
    { user_id: userId, grupo_id: grupoId, valido_ate: validoAte || null, concedido_por: u?.user?.id ?? null },
    { onConflict: 'user_id,grupo_id' });
  if (error) throw error;
}

export async function removerGrupo(userId: string, grupoId: number, isAdmin: boolean) {
  exigirAdmin(isAdmin);
  const { error } = await tabela('usuarios_grupos').delete().eq('user_id', userId).eq('grupo_id', grupoId);
  if (error) throw error;
}
