// Nomes dos usuários para exibição (histórico, aprovação, fichas, saldos): só id e nome — nunca telefone, e-mail ou
// outros dados. O nome vem de auth.users.raw_user_meta_data->>'nome' (user_metadata.nome).

export type NomeUsuario = { id: string; nome: string };
type UsuarioAuth = { id: string; email?: string | null; phone?: string | null; user_metadata?: Record<string, unknown> | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ehIdUsuario = (t: unknown) => UUID.test(String(t ?? '').trim());
const nomeDe = (u: UsuarioAuth) => String((u.user_metadata as any)?.nome ?? '').trim();
const digitos = (t: unknown) => String(t ?? '').replace(/\D/g, '');

/** Lista de usuários reduzida a { id, nome } (os demais campos são descartados aqui, no servidor). */
export function paraNomes(usuarios: UsuarioAuth[]): NomeUsuario[] {
  return (usuarios ?? []).map(u => ({ id: String(u.id), nome: nomeDe(u) }));
}

/**
 * Para cada contato pedido (e-mail ou telefone já mostrado na tela, ex.: "Conciliado por"), o nome do usuário dono dele.
 * Devolve só as chaves pedidas que pertencem a um usuário com nome; nunca devolve e-mail ou telefone que não veio no pedido.
 */
export function nomesDosContatos(usuarios: UsuarioAuth[], contatos: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of contatos ?? []) {
    const t = String(c ?? '').trim();
    if (!t) continue;
    const tel = digitos(t);
    const u = (usuarios ?? []).find(x => (t.includes('@') && String(x.email ?? '').trim().toLowerCase() === t.toLowerCase())
      || (!t.includes('@') && tel.length >= 10 && digitos(x.phone).length >= 10 && (digitos(x.phone) === tel || digitos(x.phone).endsWith(tel) || tel.endsWith(digitos(x.phone))))
      || String(x.id) === t);
    const nome = u ? nomeDe(u) : '';
    if (nome) out[c] = nome;
  }
  return out;
}

/** "por usuário <id>": o nome; sem nome cadastrado, "usuário <id curto>" (como antes). */
export function rotuloUsuarioId(id: string | null | undefined, nomes: Record<string, string>): string {
  const t = String(id ?? '').trim();
  if (!t) return '—';
  return nomes[t] || `usuário ${t.slice(0, 8)}`;
}

/**
 * Texto de "quem" gravado no lançamento (id, e-mail, telefone ou já um nome): o nome do usuário quando for um usuário
 * do app; um id sem nome vira "usuário <id curto>"; qualquer outro texto (nome, "IXC") fica como está.
 */
export function rotuloQuem(texto: string | null | undefined, nomes: Record<string, string>, contatos: Record<string, string> = {}): string {
  const t = String(texto ?? '').trim();
  if (!t) return '';
  if (ehIdUsuario(t)) return rotuloUsuarioId(t, nomes);
  return contatos[t] || t;
}

/** Textos que precisam da consulta por contato (e-mail ou telefone). */
export const ehContato = (t: unknown) => { const s = String(t ?? '').trim(); return s.includes('@') || (!ehIdUsuario(s) && digitos(s).length >= 10 && /^[\d\s()+-]+$/.test(s)); };
