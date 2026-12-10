// Banco falso para os testes da consulta de conciliações: registra cada consulta (com as operações) e responde
// conforme o cenário. Os filtros de igualdade e de "in" são aplicados; os demais (gte, lt, ilike, or) só são registrados.
export const cenario: { linhas: any[]; lancamentos: any[]; total: number; erro: boolean; travado: boolean } = { linhas: [], lancamentos: [], total: 0, erro: false, travado: false };
export const chamadas: { select: unknown; head: boolean; ops: any[][] }[] = [];

const acessor: Record<string, (r: any) => unknown> = {
  id: r => r.id,
  'dados->>origem': r => r.origem,
  'dados->>status': r => r.status,
  'dados->>conciliadoCom': r => r.conciliadoCom,
  'dados->>vinculadoA': r => r.vinculadoA,
  'dados->>numeroTitulo': r => r.numeroTitulo,
  'dados->sisgp->>numeroTitulo': r => r.sisgp?.numeroTitulo,
};

function responder(ctx: { select: unknown; head: boolean; ops: any[][] }) {
  if (cenario.erro) return { data: null, count: null, error: { message: 'falhou' } };
  if (ctx.head) return { data: null, count: cenario.total, error: null };
  let base = [...cenario.linhas, ...cenario.lancamentos];
  for (const [op, campo, valor] of ctx.ops) {
    const a = acessor[campo];
    if (!a) continue;
    if (op === 'eq') base = base.filter(r => a(r) === valor);
    if (op === 'in') base = base.filter(r => (valor as unknown[]).includes(a(r)));
  }
  const saida = ctx.select === 'id, dados' ? base.map(r => ({ id: r.id, dados: r })) : base;
  return { data: saida, count: null, error: null };
}

const METODOS = ['select', 'eq', 'neq', 'not', 'gte', 'lt', 'lte', 'ilike', 'or', 'in', 'order', 'range', 'limit'];

export function criarDbFalso() {
  return {
    from: () => {
      const ctx = { select: undefined as unknown, head: false, ops: [] as any[][] };
      chamadas.push(ctx);
      const b: any = {};
      for (const m of METODOS) {
        b[m] = (...args: any[]) => {
          if (m === 'select') { ctx.select = args[0]; ctx.head = !!args[1]?.head; }
          ctx.ops.push([m, ...args]);
          return b;
        };
      }
      b.then = (ok: (v: unknown) => unknown, falha?: (e: unknown) => unknown) => (cenario.travado ? new Promise(() => {}) : Promise.resolve(responder(ctx))).then(ok, falha);
      return b;
    },
  };
}

export function zerar() {
  chamadas.length = 0;
  cenario.linhas = []; cenario.lancamentos = []; cenario.total = 0; cenario.erro = false; cenario.travado = false;
}
