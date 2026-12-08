import { describe, it, expect } from 'vitest';
import { diasDoResumo, type ResumoMes } from '@/lib/resumo-mes';
import { acumulados, csvDiaADia, dataCurta, diferenca, linhasDiaADia, totalDaColuna } from '@/lib/comparativo-dia-a-dia';

// Resumo sintético de uma competência (o mesmo formato que vem do servidor). Cada item: dia, receitas, despesas, outroMes.
const resumo = (mes: string, itens: [string, number, number, number?][]): ResumoMes => ({
  mes, criterio: 'competencia', referencia: 'pagamento', classes: [], candidatos: [], abertas: [],
  dias: itens.map(([dia, receitas, despesas, outroMes = 0]) => ({ dia, receitas, despesas, qtd: 1, conciliados: 0, divergentes: 0, pendentes: 0, outroMes, banco: 'CONTA TESTE / 1-1', empresaNome: 'EMPRESA TESTE', filial: 'Filial - Teste' } as any)),
});
// Novembro/2026: um pago antes (20/09), dias do mês e um pago depois (01/12). Outubro/2026: dias do mês e pago em 01/11.
const NOV = resumo('2026-11', [['2026-09-20', 0, 40, 1], ['2026-11-01', 1000, 200], ['2026-11-05', 300, 0], ['2026-11-30', 0, 150], ['2026-12-01', 0, 75, 1], ['2026-12-03', 20, 0, 1]]);
const OUT = resumo('2026-10', [['2026-10-01', 800, 100], ['2026-10-05', 0, 50], ['2026-10-31', 120, 0], ['2026-11-01', 0, 30, 1]]);
const diasNov = diasDoResumo(NOV, { separarTransferencias: false });
const diasOut = diasDoResumo(OUT, { separarTransferencias: false });
const linhas = linhasDiaADia('2026-11', diasNov, '2026-10', diasOut);
const celulaDe = (lado: 'a' | 'b', data: string) => linhas.map(l => l[lado]).find(c => c?.data === data);

describe('comparativo dia a dia: mesmos números das tabelas por competência (nov/2026 × out/2026)', () => {
  it('cada dia com lançamento tem as mesmas entradas, saídas, resultado e acumulado da tabela antiga', () => {
    for (const [lado, dias] of [['a', diasNov], ['b', diasOut]] as const) for (const d of dias) {
      expect(celulaDe(lado, d.data)).toMatchObject({ entradas: d.entradas, saidas: d.saidas, resultado: d.resultado, acumulado: d.acumulado });
    }
  });

  it('totais iguais aos do rodapé antigo (entradas, saídas e resultado somados; acumulado = último)', () => {
    const soma = (dias: typeof diasNov, f: (d: typeof diasNov[number]) => number) => Math.round(dias.reduce((t, d) => t + f(d), 0) * 100) / 100;
    for (const [lado, dias] of [['a', diasNov], ['b', diasOut]] as const) {
      expect(totalDaColuna(linhas, lado, 'entradas')).toBe(soma(dias, d => d.entradas));
      expect(totalDaColuna(linhas, lado, 'saidas')).toBe(soma(dias, d => d.saidas));
      expect(totalDaColuna(linhas, lado, 'resultado')).toBe(soma(dias, d => d.resultado));
      // o Resultado total = o último acumulado da versão anterior
      expect(totalDaColuna(linhas, lado, 'resultado')).toBe(dias.at(-1)!.acumulado);
    }
    expect(totalDaColuna(linhas, 'a', 'resultado')).toBe(1000 - 200 + 300 - 150 - 40 - 75 + 20);
  });

  it('acumulado de cada métrica: começa em zero, inclui "Antes" e os dias 32+; o do último dia = total da métrica', () => {
    for (const lado of ['a', 'b'] as const) for (const m of ['resultado', 'entradas', 'saidas'] as const) {
      const acc = acumulados(linhas, lado, m);
      const soma = Math.round(linhas.reduce((t, l) => t + (l[lado]?.[m] ?? 0), 0) * 100) / 100;
      expect(acc.at(-1)).toBe(soma);
      expect(acc.at(-1)).toBe(totalDaColuna(linhas, lado, m));
    }
    expect(acumulados(linhas, 'a', 'saidas')[0]).toBe(40); // "Antes" (20/09) já entra
  });

  it('Resultado: o acumulado bate, linha a linha, com a coluna Acumulado da versão anterior', () => {
    for (const lado of ['a', 'b'] as const) {
      const acc = acumulados(linhas, lado, 'resultado');
      linhas.forEach((l, i) => { if (l[lado]) expect(acc[i]).toBe(l[lado]!.acumulado); });
    }
  });

  it('dia que não existe no mês (31/11) repete o acumulado anterior', () => {
    const i30 = linhas.findIndex(l => l.chave === 'dia-30'), i31 = linhas.findIndex(l => l.chave === 'dia-31');
    expect(linhas[i31]!.a).toBeNull();
    expect(acumulados(linhas, 'a', 'resultado')[i31]).toBe(acumulados(linhas, 'a', 'resultado')[i30]);
  });

  it('dia sem lançamento entra com 0 e repete o acumulado; dia que não existe no mês (31/11) fica vazio', () => {
    const d2 = linhas.find(l => l.chave === 'dia-2')!;
    expect(d2.a).toMatchObject({ data: '2026-11-02', resultado: 0, acumulado: 760 }); // -40 (20/09) + 800 (01/11)
    const d31 = linhas.find(l => l.chave === 'dia-31')!;
    expect(d31.a).toBeNull();
    expect(d31.b).toMatchObject({ data: '2026-10-31', entradas: 120 });
  });
});

describe('pagos fora do mês da competência', () => {
  it('competência nov/2026 paga em 01/12 vai para o dia 32 (com "pago em outro mês"); 03/12 → dia 34', () => {
    const l32 = linhas.find(l => l.chave === 'dia-32')!;
    expect(l32.tipo).toBe('depois');
    expect(l32.a).toMatchObject({ data: '2026-12-01', saidas: 75, outroMes: true });
    expect(linhas.find(l => l.chave === 'dia-34')!.a).toMatchObject({ data: '2026-12-03', outroMes: true });
  });

  it('competência out/2026 paga em 01/11 também vai para o dia 32', () => {
    expect(linhas.find(l => l.chave === 'dia-32')!.b).toMatchObject({ data: '2026-11-01', saidas: 30, outroMes: true });
  });

  it('pago em 20/09 (antes do mês) aparece em "Antes", no topo, com a data real', () => {
    expect(linhas[0]).toMatchObject({ rotulo: 'Antes', tipo: 'antes' });
    expect(linhas[0]!.a).toMatchObject({ data: '2026-09-20', saidas: 40, outroMes: true, acumulado: -40 });
    expect(linhas[0]!.b).toBeNull();
    expect(linhas[1]!.chave).toBe('dia-1');
  });
});

describe('diferença, data e CSV', () => {
  it('diferença A − B em valor e %; em Saídas, menor é melhor', () => {
    expect(diferenca(1000, 800, 'resultado')).toEqual({ valor: 200, pct: 25, melhor: true });
    expect(diferenca(200, 100, 'saidas')).toEqual({ valor: 100, pct: 100, melhor: false });
    expect(diferenca(50, 100, 'saidas')!.melhor).toBe(true);
    expect(diferenca(null, 100, 'resultado')).toBeNull();
  });
  it('data com dia da semana: "dom 01/11"', () => {
    expect(dataCurta('2026-11-01')).toBe('dom 01/11');
  });
  it('CSV com as duas colunas e a diferença de todas as métricas, e o Total', () => {
    const csv = csvDiaADia(linhas, 'nov/2026', 'out/2026').split('\n');
    const cab = csv[0]!.split(';');
    expect(cab.slice(0, 11)).toEqual(['Dia', 'Data nov/2026', 'Outro mês nov/2026', 'Data out/2026', 'Outro mês out/2026',
      'Resultado nov/2026 do dia', 'Resultado nov/2026 acumulado', 'Resultado out/2026 do dia', 'Resultado out/2026 acumulado', 'Resultado diferença do dia', 'Resultado diferença acumulada']);
    expect(cab).toHaveLength(5 + 3 * 6);
    expect(cab).not.toContain('Acumulado nov/2026');
    expect(csv[1]!.startsWith('Antes;20/09/2026;sim;;;-40,00;-40,00;;0,00;;-40,00')).toBe(true);
    // Total: Resultado nov 855 (do dia = acumulado), out 740, diferença 115 (nas duas)
    expect(csv.at(-1)!.startsWith('Total;;;;;855,00;855,00;740,00;740,00;115,00;115,00;1320,00;1320,00;920,00;920,00;400,00;400,00;')).toBe(true);
  });
});

