import { describe, it, expect } from 'vitest';
import { abaFiltros } from '@/lib/exportacao-lancamentos';
import { textoPeriodo, intervaloVencimento, intervaloPagamento } from '@/lib/contas-pagar-periodos';

describe('Excel de Contas a Pagar: a aba Filtros mostra o período escolhido', () => {
  it('Vencimento Tudo e Pagamento Sem filtro aparecem como escolhidos', () => {
    const venc = intervaloVencimento('tudo', {}, '2026-12-02');
    const pag = intervaloPagamento('', {}, '2026-12-02');
    const aba: any = abaFiltros({
      filtros: [['Vencimento', textoPeriodo('tudo', venc)], ['Data de pagamento', textoPeriodo('', pag)], ['Competência', 'Todas']],
      linhas: 0, total: 0, usuario: 'x', agora: new Date('2026-12-02T12:00:00Z'),
    });
    const linhas = JSON.stringify(aba);
    expect(linhas).toContain('Vencimento');
    expect(linhas).toContain('Tudo');
    expect(linhas).toContain('Sem filtro');
    expect(linhas).toContain('Competência');
  });

  it('Mês atual aparece com as datas do intervalo', () => {
    const mes = intervaloVencimento('mes', {}, '2026-12-02');
    expect(textoPeriodo('mes', mes)).toBe('Mês atual (01/12/2026 a 31/12/2026)');
  });
});
