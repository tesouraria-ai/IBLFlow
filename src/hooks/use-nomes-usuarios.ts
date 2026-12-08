import { useEffect, useMemo, useState } from 'react';
import { ehContato, rotuloQuem, rotuloUsuarioId } from '@/lib/nomes-usuarios';

// Cache da sessão (módulo): a lista de nomes é lida uma vez; cada e-mail/telefone, uma vez. Falha → sem nomes (mostra o
// id curto / o texto como hoje) e tenta de novo na próxima abertura.
let lista: Promise<Record<string, string>> | null = null;
const porContato = new Map<string, Promise<string | null>>();

export function carregarNomesUsuarios(): Promise<Record<string, string>> {
  if (!lista) {
    // Função do servidor carregada sob demanda (só quando um nome é pedido).
    lista = import('@/lib/nomes-usuarios.functions')
      .then(m => m.listarNomesUsuarios() as Promise<{ id: string; nome: string }[]>)
      .then(l => Object.fromEntries((l ?? []).filter(u => u.nome).map(u => [u.id, u.nome])))
      .catch(() => { lista = null; return {}; });
  }
  return lista;
}

export function carregarNomesDosContatos(contatos: string[]): Promise<Record<string, string>> {
  const novos = [...new Set(contatos.map(c => String(c ?? '').trim()).filter(c => c && ehContato(c) && !porContato.has(c)))];
  if (novos.length) {
    const pedido = import('@/lib/nomes-usuarios.functions')
      .then(m => m.nomesPorContato({ data: { contatos: novos } }) as Promise<Record<string, string>>)
      .catch(() => null);
    for (const c of novos) porContato.set(c, pedido.then(r => { if (!r) porContato.delete(c); return r?.[c] ?? null; }));
  }
  const alvo = [...new Set(contatos.map(c => String(c ?? '').trim()).filter(c => porContato.has(c)))];
  return Promise.all(alvo.map(c => porContato.get(c)!.then(n => [c, n] as const)))
    .then(pares => Object.fromEntries(pares.filter(([, n]) => n)) as Record<string, string>);
}

/** Só para testes: esquece o cache da sessão. */
export function limparCacheNomesUsuarios() { lista = null; porContato.clear(); }

/**
 * Nomes dos usuários para exibir no lugar do id/e-mail. `contatos`: textos já na tela (ex.: "Conciliado por") que podem ser
 * e-mail ou telefone de um usuário. `ativo` = false não busca nada (ex.: diálogo fechado).
 */
export function useNomesUsuarios(contatos: (string | null | undefined)[] = [], ativo = true) {
  const [nomes, setNomes] = useState<Record<string, string>>({});
  const [doContato, setDoContato] = useState<Record<string, string>>({});
  const chave = contatos.filter(Boolean).join('\u0001');
  useEffect(() => {
    if (!ativo) return;
    let vivo = true;
    carregarNomesUsuarios().then(n => { if (vivo) setNomes(n); });
    return () => { vivo = false; };
  }, [ativo]);
  useEffect(() => {
    if (!ativo || !chave) return;
    let vivo = true;
    carregarNomesDosContatos(chave.split('\u0001')).then(r => { if (vivo) setDoContato(x => ({ ...x, ...r })); });
    return () => { vivo = false; };
  }, [ativo, chave]);
  return useMemo(() => ({
    nomes,
    /** "usuário <id>" → nome (sem nome: "usuário <id curto>"). */
    usuario: (id: string | null | undefined) => rotuloUsuarioId(id, nomes),
    /** Texto de quem fez (id, e-mail, telefone ou nome) → nome quando for usuário do app; senão o próprio texto. */
    quem: (texto: string | null | undefined) => rotuloQuem(texto, nomes, doContato),
  }), [nomes, doContato]);
}
