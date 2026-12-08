/** Papéis do enum app_role: user, aprovador, admin. Um papel por usuário. */
export const PAPEIS = ['user', 'aprovador', 'admin'] as const;
export type Papel = (typeof PAPEIS)[number];
export const ROTULO_PAPEL: Record<Papel, string> = { user: 'Usuário', aprovador: 'Aprovador', admin: 'Administrador' };
/** Papel efetivo de quem tem várias linhas em user_roles (acessos antigos: user + admin): admin > aprovador > user. */
export function papelDe(roles: string[]): Papel {
  return roles.includes('admin') ? 'admin' : roles.includes('aprovador') ? 'aprovador' : 'user';
}
