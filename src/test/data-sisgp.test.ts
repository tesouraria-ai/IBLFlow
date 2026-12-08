import { describe, it, expect } from 'vitest';
import { dataSisgp, dataDeSerial } from '@/lib/sisgp';
import { converterValor } from '@/lib/importacao-planilha';
import { criarClienteGoogle } from '@/lib/google-api';

describe('data da aba SISGP (mesma função na importação manual e na automática)', () => {
  it('dd/mm/aaaa é dia primeiro: 05/11/2026 é 5 de novembro, não maio', () => {
    expect(dataSisgp('05/11/2026')).toBe('2026-11-05');
    expect(dataSisgp('26/11/2026')).toBe('2026-11-26');
    expect(dataSisgp('05/11/2026')).not.toBe('2026-05-11');
  });
  it('número de série do Sheets: 46331 é 5 de novembro de 2026; fração de hora é ignorada', () => {
    expect(dataDeSerial(46331)).toBe('2026-11-05');
    expect(dataSisgp(46331)).toBe('2026-11-05');
    expect(dataSisgp(46331.75)).toBe('2026-11-05');
  });
  it('texto com hora e aaaa-mm-dd são aceitos', () => {
    expect(dataSisgp('05/11/2026 14:30')).toBe('2026-11-05');
    expect(dataSisgp('05/11/2026 9:05:00')).toBe('2026-11-05');
    expect(dataSisgp('2026-11-05')).toBe('2026-11-05');
  });
  it('o que não é data válida vira vazio (nunca uma data inventada)', () => {
    expect(dataSisgp('31/02/2026')).toBe('');
    expect(dataSisgp('13/13/2026')).toBe('');
    expect(dataSisgp('ontem')).toBe('');
    expect(dataSisgp('')).toBe('');
    expect(dataSisgp(undefined)).toBe('');
  });
});

describe('valor da aba', () => {
  it('número direto e texto com vírgula decimal', () => {
    expect(converterValor(80)).toBe(80);
    expect(converterValor('1.234,50')).toBe(1234.5);
    expect(converterValor('80,5')).toBe(80.5);
  });
});

describe('leitura do Sheets pede valores crus e datas como número de série', () => {
  it('lerAba envia UNFORMATTED_VALUE e SERIAL_NUMBER e devolve os números como números', async () => {
    const urls: string[] = [];
    const fn = (async (url: string) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ values: [['data'], [46331, 80]] }), { status: 200 });
    }) as unknown as typeof fetch;
    const g = criarClienteGoogle('token', fn);
    const valores = await g.lerAba('PLAN', 'Receitas Sisgp');
    expect(urls[0]).toContain('valueRenderOption=UNFORMATTED_VALUE');
    expect(urls[0]).toContain('dateTimeRenderOption=SERIAL_NUMBER');
    expect(valores[1]).toEqual([46331, 80]);
  });
});
