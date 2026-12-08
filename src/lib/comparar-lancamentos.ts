// Comparação linha a linha entre a planilha (Programação) e os lançamentos do app, para uma conta/visão e um período.
// Cada linha conta individualmente (rateios e linhas repetidas valem como várias), pela chave data|valor|item|filial.
import type { Movimento } from './types';
import { dataDeReferencia, type DataReferencia } from './calendar-utils';

export type LinhaDivergente = {
  lado: 'falta no app' | 'sobra no app';
  id: string;          // id do lançamento no app, ou "linha N" da planilha
  data: string;
  valor: number;
  item: string;
  filial: string;
  banco: string;
  classificacao: string;
  motivo: string;
};

const norm = (s?: string) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const cent = (v: unknown) => Math.round((Number(v) || 0) * 100); // com sinal (-0,01 ≠ 0,01)
const linhaPlanilha = (m: Movimento) => { const n = String(m.id).match(/-L(\d+)(?:-\d+)?(?:-[0-9a-z]{6})?$/)?.[1]; return n ? `linha ${n}` : m.id; };

export function compararLancamentos(planilha: Movimento[], app: Movimento[], opcoes: {
  dataInicial: string; dataFinal: string; referencia: DataReferencia; filtro: (m: Movimento) => boolean;
}): { faltam: LinhaDivergente[]; sobram: LinhaDivergente[] } {
  const ref = (m: Movimento) => dataDeReferencia(m, opcoes.referencia);
  const noPeriodo = (m: Movimento) => { const d = ref(m); return d >= opcoes.dataInicial && d <= opcoes.dataFinal; };
  const chave = (m: Movimento) => `${ref(m)}|${cent(m.valor)}|${norm(m.item)}|${norm(m.filial)}`;
  const semData = (m: Movimento) => `${cent(m.valor)}|${norm(m.item)}|${norm(m.filial)}`;
  const semConta = (m: Movimento) => `${ref(m)}|${cent(m.valor)}|${norm(m.item)}`;

  const agrupar = (lista: Movimento[]) => {
    const g = new Map<string, Movimento[]>();
    for (const m of lista) g.set(chave(m), [...(g.get(chave(m)) ?? []), m]);
    return g;
  };
  const indice = (lista: Movimento[], f: (m: Movimento) => string) => {
    const g = new Map<string, Movimento[]>();
    for (const m of lista) g.set(f(m), [...(g.get(f(m)) ?? []), m]);
    return g;
  };

  const planVisao = planilha.filter(m => opcoes.filtro(m) && noPeriodo(m));
  const appVisao = app.filter(m => opcoes.filtro(m) && noPeriodo(m));
  const gPlan = agrupar(planVisao);
  const gApp = agrupar(appVisao);
  // Índices para explicar o motivo: mesma linha em outra data (na visão) ou em outra conta (fora da visão).
  const appOutraData = indice(app.filter(opcoes.filtro), semData);
  const planOutraData = indice(planilha.filter(opcoes.filtro), semData);
  const appOutraConta = indice(app.filter(m => !opcoes.filtro(m)), semConta);
  const planOutraConta = indice(planilha.filter(m => !opcoes.filtro(m)), semConta);
  const fmt = (d: string) => d.split('-').reverse().join('/');

  const linha = (lado: LinhaDivergente['lado'], m: Movimento, motivo: string): LinhaDivergente => ({
    lado, id: lado === 'falta no app' ? linhaPlanilha(m) : m.id, data: ref(m), valor: cent(m.valor) / 100, item: m.item ?? '',
    filial: m.filial ?? '', banco: m.banco ?? '', classificacao: m.classificacao ?? '', motivo,
  });

  const faltam: LinhaDivergente[] = [];
  const sobram: LinhaDivergente[] = [];
  for (const k of new Set([...gPlan.keys(), ...gApp.keys()])) {
    const p = gPlan.get(k) ?? [];
    const a = gApp.get(k) ?? [];
    for (const m of p.slice(a.length)) {
      const motivo = a.length
        ? `linha repetida na planilha (${p.length}×, rateio) — o app tem ${a.length}`
        : (() => {
          const outraData = (appOutraData.get(semData(m)) ?? []).find(x => ref(x) !== ref(m));
          if (outraData) return `no app com outra data (${fmt(ref(outraData))})`;
          const outraConta = appOutraConta.get(semConta(m))?.[0];
          if (outraConta) return `no app em outra conta (${outraConta.banco || 'sem banco'})`;
          return 'não está no app (não importado)';
        })();
      faltam.push(linha('falta no app', m, motivo));
    }
    for (const m of a.slice(p.length)) {
      const motivo = p.length
        ? `repetido no app (${a.length}×) — a planilha tem ${p.length}`
        : (() => {
          const outraData = (planOutraData.get(semData(m)) ?? []).find(x => ref(x) !== ref(m));
          if (outraData) return `na planilha com outra data (${fmt(ref(outraData))})`;
          const outraConta = planOutraConta.get(semConta(m))?.[0];
          if (outraConta) return `na planilha em outra conta (${outraConta.banco})`;
          return 'não está na planilha';
        })();
      sobram.push(linha('sobra no app', m, motivo));
    }
  }
  const ordem = (x: LinhaDivergente, y: LinhaDivergente) => x.data.localeCompare(y.data) || y.valor - x.valor;
  return { faltam: faltam.sort(ordem), sobram: sobram.sort(ordem) };
}

export function csvDivergencias(linhas: LinhaDivergente[]): string {
  const c = (v: unknown) => `"${String(v ?? '').replace(/[\r\n]+/g, ' ').replace(/"/g, '""')}"`;
  const cab = ['Lado', 'Id/linha', 'Data', 'Valor', 'Item', 'Filial', 'Banco', 'Classificação', 'Motivo'];
  return '﻿' + [cab.join(';'), ...linhas.map(l => [l.lado, l.id, l.data, l.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 }), l.item, l.filial, l.banco, l.classificacao, l.motivo].map(c).join(';'))].join('\n');
}
