// Sócios (os mesmos nomes das fichas em fichas_socios) e regras puras, sem acesso ao banco: usadas pelas Retiradas,
// pelas Fichas e pela importação de linhas "Ficha Sócio".

/** Sócios válidos, na ordem da matriz de Retiradas. São os nomes das 8 fichas. */
export const SOCIOS = [
  'Leonardo Oliveira',
  'Edgar Oliveira Abreu',
  'Victor Oliveira',
  'Marcia Maria',
  'Edgar Ribeiro',
  'Otavio Socorro Alves Santa Rosa',
  'Rodolfo Fiaschi Ricciardi',
  'Marcos Abreu',
] as const;

/** Sem acento, minúsculas, espaços simples. */
export function normalizar(texto?: string | null): string {
  return String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Conta "Ficha Sócio" (id 143, tipo ficha, empresa "Todas"). */
export function ehContaFicha(conta: { nome?: string | null; tipo?: string | null } | string | null | undefined): boolean {
  if (!conta) return false;
  if (typeof conta !== 'string' && conta.tipo === 'ficha') return true;
  const nome = typeof conta === 'string' ? conta : conta.nome;
  return normalizar(nome).replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim() === 'ficha socio';
}

/** Formas aceitas para achar o sócio num texto: nome completo, dois primeiros nomes e o primeiro nome quando só um
 *  sócio o tem ("Edgar" sozinho é ambíguo: Edgar Oliveira Abreu e Edgar Ribeiro). */
function apelidos(nomes: readonly string[]): { socio: string; apelido: string }[] {
  const primeiro = (n: string) => normalizar(n).split(' ')[0];
  const contagem = new Map<string, number>();
  for (const n of nomes) contagem.set(primeiro(n), (contagem.get(primeiro(n)) ?? 0) + 1);
  return nomes.flatMap(n => {
    const t = normalizar(n).split(' ');
    const lista = new Set([t.join(' '), t.slice(0, 2).join(' ')]);
    if (contagem.get(t[0]) === 1) lista.add(t[0]);
    return [...lista].map(apelido => ({ socio: n, apelido }));
  });
}

/** Sócio indicado nos textos da linha (coluna Sócio, plano, item). Devolve o nome da ficha, ou undefined quando
 *  nenhum ou mais de um sócio aparece (o operador escolhe). */
export function socioIndicado(textos: Array<string | null | undefined>, nomes: readonly string[] = SOCIOS): string | undefined {
  const alvo = ` ${textos.map(t => normalizar(t).replace(/[^a-z0-9 ]/g, ' ')).join(' | ')} `.replace(/\s+/g, ' ');
  const achados = apelidos(nomes).filter(a => alvo.includes(` ${a.apelido} `));
  if (!achados.length) return undefined;
  const socios = new Set(achados.map(a => a.socio));
  return socios.size === 1 ? [...socios][0] : undefined;
}
