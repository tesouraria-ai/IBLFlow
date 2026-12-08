// Supabase simulado em memória para testes: aplica no "servidor" os filtros (gte/lt/lte/eq/is/in), a ordem por id
// e a paginação (range), como o PostgREST. Registra cada consulta para os testes conferirem o que foi buscado.
export type LinhaTabela = { id: string; dados: any; created_at?: string; tipo?: string; posicao?: number };

export function criarSupabaseMemoria(opcoes: { latenciaMs?: number; rpc?: (nome: string, args?: any) => any; paginaInstavelSemId?: boolean; maxLinhas?: number } = {}) {
  const tabelas: Record<string, LinhaTabela[]> = { movimentos: [], catalogos: [], bancos: [], atividades: [] };
  const consultas: { tabela: string; filtros: string[]; cabeca: boolean; colunas: string; de: number; ate: number }[] = [];
  const espera = () => (opcoes.latenciaMs ? new Promise(r => setTimeout(r, opcoes.latenciaMs)) : Promise.resolve());

  function campo(linha: LinhaTabela, caminho: string) {
    if (caminho.startsWith('dados->>')) { const v = linha.dados?.[caminho.slice(8)]; return v === undefined || v === null ? null : String(v); }
    return (linha as any)[caminho];
  }

  function from(tabela: string) {
    const filtros: ((l: LinhaTabela) => boolean)[] = [];
    const descricao: string[] = [];
    const ordens: string[] = [];
    let colunas = '*';
    let cabeca = false;
    let contar = false;
    let de = 0; let ate = Number.MAX_SAFE_INTEGER;
    const q: any = {
      select: (c: string, o?: { head?: boolean; count?: string }) => { colunas = c; cabeca = !!o?.head; contar = !!o?.count; return q; },
      order: (c: string) => { ordens.push(c); return q; },
      gte: (c: string, v: string) => { descricao.push(`${c}>=${v}`); filtros.push(l => { const x = campo(l, c); return x !== null && x >= v; }); return q; },
      lt: (c: string, v: string) => { descricao.push(`${c}<${v}`); filtros.push(l => { const x = campo(l, c); return x !== null && x < v; }); return q; },
      lte: (c: string, v: string) => { descricao.push(`${c}<=${v}`); filtros.push(l => { const x = campo(l, c); return x !== null && x <= v; }); return q; },
      eq: (c: string, v: string) => { descricao.push(`${c}=${v}`); filtros.push(l => campo(l, c) === String(v)); return q; },
      is: (c: string, v: null) => { descricao.push(`${c} is ${v}`); filtros.push(l => campo(l, c) === v); return q; },
      in: (c: string, vs: string[]) => { descricao.push(`${c} in ${vs}`); filtros.push(l => vs.includes(campo(l, c))); return q; },
      range: (a: number, b: number) => { de = a; ate = b; return q; },
      then: (ok: (r: any) => void, erro?: (e: any) => void) => espera().then(() => {
        consultas.push({ tabela, filtros: descricao, cabeca, colunas, de, ate });
        const todas = (tabelas[tabela] ?? []).filter(l => filtros.every(f => f(l)));
        if (cabeca) return { data: null, count: todas.length, error: null };
        const ordenadas = [...todas].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        // Sem "id" na ordem, simula o banco devolvendo páginas sobrepostas (linhas repetidas e outras nunca lidas).
        const inicio = opcoes.paginaInstavelSemId && !ordens.includes('id') ? Math.max(0, de - 300) : de;
        const pagina = ordenadas.slice(inicio, inicio + Math.min(ate - de + 1, opcoes.maxLinhas ?? Number.MAX_SAFE_INTEGER)); // limite de linhas do servidor
        const data = colunas === '*' ? pagina : pagina.map(l => Object.fromEntries(colunas.split(',').map(s => s.trim()).map(s => {
          const [alias, caminho] = s.includes(':') ? s.split(':') : [s, s];
          return [alias, campo(l, caminho)];
        })));
        return { data, error: null, ...(contar ? { count: todas.length } : {}) };
      }).then(ok, erro),
    };
    return q;
  }

  const supabase = {
    from,
    rpc: async (nome: string, args?: any) => {
      await espera();
      consultas.push({ tabela: `rpc:${nome}`, filtros: [JSON.stringify(args ?? {})], cabeca: false, colunas: '', de: 0, ate: 0 });
      return opcoes.rpc ? opcoes.rpc(nome, args) : { data: null, error: { code: 'PGRST202', message: 'função não existe' } };
    },
    auth: { getUser: async () => ({ data: { user: null } }) },
  };
  return { supabase, tabelas, consultas };
}
