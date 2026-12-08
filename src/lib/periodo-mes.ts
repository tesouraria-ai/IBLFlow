// Período "De/Até" dentro do mês do topo (Receitas: abas Lançamentos e Resumo por tipo). Padrão: o mês inteiro, que
// não recorta nada (no modo Competência continuam os dias de outro mês que pertencem à competência).

export type PeriodoMes = { de: string; ate: string };
export type AtalhoPeriodo = 'hoje' | 'ontem' | 'semana';

const dois = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`;
const dataLocal = (s: string) => { const [a, m, d] = s.split('-').map(Number); return new Date(a!, m! - 1, d!); };

/** Primeiro e último dia do mês AAAA-MM. */
export function periodoDoMes(mes: string): PeriodoMes {
  const [a, m] = mes.split('-').map(Number);
  return { de: `${mes}-01`, ate: `${mes}-${dois(new Date(a!, m!, 0).getDate())}` };
}

/** Prende o período ao mês (datas vazias ou fora viram os limites; De depois de Até: troca). */
export function limitarAoMes(p: Partial<PeriodoMes>, mes: string): PeriodoMes {
  const lim = periodoDoMes(mes);
  const prender = (d: string | undefined, padrao: string) => (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d) ? padrao : d < lim.de ? lim.de : d > lim.ate ? lim.ate : d);
  const de = prender(p.de, lim.de); const ate = prender(p.ate, lim.ate);
  return de <= ate ? { de, ate } : { de: ate, ate: de };
}

export const ehMesInteiro = (p: PeriodoMes, mes: string) => { const lim = periodoDoMes(mes); return p.de === lim.de && p.ate === lim.ate; };

/** Atalhos: Hoje, Ontem e Esta semana (segunda a domingo), recortados ao mês. null quando não cai no mês. */
export function periodoDoAtalho(atalho: AtalhoPeriodo, mes: string, hoje: string): PeriodoMes | null {
  const h = dataLocal(hoje);
  let de: string; let ate: string;
  if (atalho === 'hoje') { de = ate = hoje; }
  else if (atalho === 'ontem') { const o = new Date(h); o.setDate(o.getDate() - 1); de = ate = iso(o); }
  else {
    const seg = new Date(h); seg.setDate(seg.getDate() - ((seg.getDay() + 6) % 7));
    const dom = new Date(seg); dom.setDate(dom.getDate() + 6);
    de = iso(seg); ate = iso(dom);
  }
  const lim = periodoDoMes(mes);
  if (ate < lim.de || de > lim.ate) return null;
  return { de: de < lim.de ? lim.de : de, ate: ate > lim.ate ? lim.ate : ate };
}

/** O dia está no período? Mês inteiro (ou sem período) não recorta. */
export const noPeriodo = (dia: string, p: PeriodoMes | null | undefined) => !p || (!!dia && dia >= p.de && dia <= p.ate);

/** "03/11 a 07/11/2026"; um dia só: "03/11/2026". */
export function textoPeriodo(p: PeriodoMes): string {
  const dm = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
  const completo = (s: string) => `${dm(s)}/${s.slice(0, 4)}`;
  if (p.de === p.ate) return completo(p.de);
  return p.de.slice(0, 4) === p.ate.slice(0, 4) ? `${dm(p.de)} a ${completo(p.ate)}` : `${completo(p.de)} a ${completo(p.ate)}`;
}
