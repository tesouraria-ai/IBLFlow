// Cargo do usuário (Analista, Gerente, Coordenador, Supervisor), gravado na tabela usuarios_cargos (uma linha por
// usuário: user_id + cargo). Só o administrador altera. Regra com o papel (user_roles):
//   Analista → só papel Usuário; Gerente, Coordenador, Supervisor → só papel Aprovador; Administrador → qualquer cargo.
// O perfil de ações em Contas a Pagar sai do papel + cargo (perfilDeAcoes).
import { supabase } from '@/integrations/supabase/client';
import type { Papel } from './papeis';

// Mesma grafia do banco (CHECK de usuarios_cargos.cargo): inicial maiúscula.
export const CARGOS = ['Analista', 'Gerente', 'Coordenador', 'Supervisor'] as const;
export type Cargo = (typeof CARGOS)[number];
export const ROTULO_CARGO: Record<Cargo, string> = { Analista: 'Analista', Gerente: 'Gerente', Coordenador: 'Coordenador', Supervisor: 'Supervisor' };
export const CARGOS_DE_GESTAO: Cargo[] = ['Gerente', 'Coordenador', 'Supervisor'];

/** Cargo na grafia do banco, aceitando qualquer caixa na leitura ("analista", "GERENTE"…). Desconhecido: null. */
export const cargoDe = (v: unknown): Cargo | null => CARGOS.find(c => c.toLowerCase() === String(v ?? '').trim().toLowerCase()) ?? null;
export const ehCargo = (v: unknown): v is Cargo => cargoDe(v) !== null;

/** Cargo combina com o papel? Devolve a mensagem de erro, ou null quando pode. */
export function validarCargo(cargo: Cargo, papel: Papel): string | null {
  if (papel === 'admin') return null;
  if (cargo === 'Analista') return papel === 'user' ? null : 'Analista só com o papel Usuário.';
  return papel === 'aprovador' ? null : `${ROTULO_CARGO[cargo]} só com o papel Aprovador.`;
}

/** Perfil das ações de pagamento: administrador (todas), gestão (Gerente/Coordenador/Supervisor, ou Aprovador sem cargo)
 *  ou analista (Analista, ou Usuário sem cargo). */
export type PerfilAcoes = 'admin' | 'gestao' | 'analista';
export function perfilDeAcoes(papel: Papel, cargo: Cargo | null): PerfilAcoes {
  if (papel === 'admin') return 'admin';
  if (cargo && CARGOS_DE_GESTAO.includes(cargo)) return 'gestao';
  if (cargo === 'Analista') return 'analista';
  return papel === 'aprovador' ? 'gestao' : 'analista';
}

// ---------- Banco (usuarios_cargos: user_id, cargo) ----------
const tabela = () => supabase.from('usuarios_cargos' as any) as any;
const tabelaAusente = (e: any) => ['42P01', 'PGRST205'].includes(String(e?.code ?? '')) || /does not exist|could not find the table|schema cache/i.test(String(e?.message ?? ''));

/** Cargos de todos os usuários (tela Usuários, admin). Sem a tabela: vazio. */
export async function carregarCargos(): Promise<Record<string, Cargo>> {
  const { data, error } = await tabela().select('user_id, cargo');
  if (error) { if (tabelaAusente(error)) return {}; throw new Error(`Não foi possível ler os cargos: ${error.message}`); }
  const mapa: Record<string, Cargo> = {};
  for (const r of data ?? []) { const c = cargoDe(r?.cargo); if (c && r?.user_id) mapa[String(r.user_id)] = c; }
  return mapa;
}

/** Cargo de um usuário (o logado, para as ações). Sem cargo, sem tabela ou erro de leitura: null. */
export async function carregarCargoDoUsuario(userId: string): Promise<Cargo | null> {
  try {
    const { data, error } = await tabela().select('cargo').eq('user_id', userId).maybeSingle();
    if (error) return null;
    return cargoDe(data?.cargo);
  } catch { return null; }
}

/** Grava o cargo (só administrador; valida com o papel). */
export async function salvarCargo(isAdmin: boolean, userId: string, cargo: Cargo, papel: Papel): Promise<void> {
  if (!isAdmin) throw new Error('Somente o administrador altera o cargo.');
  const erro = validarCargo(cargo, papel);
  if (erro) throw new Error(erro);
  // Grava na grafia do banco (Analista, Gerente, Coordenador, Supervisor).
  const { error } = await tabela().upsert({ user_id: userId, cargo: cargoDe(cargo) ?? cargo }, { onConflict: 'user_id' });
  if (error) throw new Error(tabelaAusente(error) ? 'A tabela usuarios_cargos não foi encontrada no banco.' : `Não foi possível gravar o cargo: ${[error.code, error.message].filter(Boolean).join(': ')}`);
}
