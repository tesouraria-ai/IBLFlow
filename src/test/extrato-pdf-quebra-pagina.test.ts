import { describe, it, expect } from 'vitest';
import { linhasPdfParaRows, resultadoDasLinhasPdf, type LinhaPdf } from '@/lib/extrato-parser';

// Linhas como o leitor monta do PDF do Bradesco (posição x das colunas e y por página; o y recomeça em cada página).
// Dados sintéticos: cliente fictício; formato real (PIX em duas linhas: "PIX QR CODE DINAMIC" e "REM: Nome dd/mm"
// com Dcto, valor e saldo).
const item = (x: number, texto: string, largura = 40) => ({ x, largura, texto });
const ln = (pagina: number, y: number, ...itens: ReturnType<typeof item>[]): LinhaPdf => ({ pagina, y, texto: itens.map(i => i.texto).join(' '), itens });

const X = { data: 30, hist: 90, dcto: 330, credito: 400, debito: 480, saldo: 560 };
const cabecalhoBanco = (p: number) => ln(p, 800, item(30, 'Extrato de: Ag: 1234 | Conta: 0014455-0 | Movimentação entre: 01/11/2026 e 11/11/2026', 400));
const cabecalhoTabela = (p: number, y = 780) => ln(p, y, item(X.data, 'Data'), item(X.hist, 'Lançamento'), item(X.dcto, 'Dcto.'), item(X.credito, 'Crédito (R$)', 60), item(X.debito, 'Débito (R$)', 55), item(X.saldo, 'Saldo (R$)', 50));

describe('Extrato PDF · lançamento dividido pela quebra de página', () => {
  // Página 1: cabeçalho do banco e da tabela, uma tarifa completa e, no pé, a 1ª linha do PIX (sem valor).
  // Página 2 (sem cabeçalho nem rodapé, como no PDF real): no topo, "REM: … 10/11" com Dcto, valor e saldo.
  const linhas: LinhaPdf[] = [
    cabecalhoBanco(1),
    cabecalhoTabela(1),
    ln(1, 760, item(X.data, '10/11/2026'), item(X.hist, 'TARIFA BANCARIA'), item(X.dcto + 2, '9'), item(X.debito + 20, '1,80'), item(X.saldo + 5, '292.557,59')),
    ln(1, 756, item(X.hist, 'LIQUIDACAO QRCODE PIX')),
    ln(1, 60, item(X.hist, 'PIX QR CODE DINAMIC')),
    ln(2, 790, item(X.hist, 'REM: Cliente Teste de Mat 10/11'), item(X.dcto + 2, '1142129'), item(X.credito + 20, '99,90'), item(X.saldo + 5, '292.657,49')),
    ln(2, 770, item(X.hist, 'PIX QR CODE DINAMIC')),
    ln(2, 766, item(X.hist, 'REM: Outro Cliente 10/11'), item(X.dcto + 2, '1142200'), item(X.credito + 20, '50,00'), item(X.saldo + 5, '292.707,49')),
    ln(3, 790, item(X.hist, 'Total'), item(X.credito + 20, '149,90'), item(X.debito + 20, '1,80')),
    ln(3, 770, item(X.hist, 'Lançamentos Futuros')),
  ];

  it('as duas linhas viram UMA operação, com a descrição inteira na ordem de leitura e o Dcto, valor e saldo da 2ª', () => {
    const rows = linhasPdfParaRows(linhas);
    expect(rows).toHaveLength(3);
    const pix = rows[1]!;
    expect(pix).toEqual({ DATA: '2026-11-10', LANCAMENTO: 'PIX QR CODE DINAMIC REM: Cliente Teste de Mat 10/11', VALOR: '99,90', FLUXO: 'ENTRADA', SALDO: '292657.49', DCTO: '1142129' });
    // as demais continuam inteiras e separadas
    expect(rows[0]).toMatchObject({ LANCAMENTO: 'TARIFA BANCARIA LIQUIDACAO QRCODE PIX', VALOR: '-1,80', FLUXO: 'SAÍDA', DCTO: '9' });
    expect(rows[2]).toMatchObject({ LANCAMENTO: 'PIX QR CODE DINAMIC REM: Outro Cliente 10/11', VALOR: '50,00', FLUXO: 'ENTRADA', DCTO: '1142200' });
  });

  it('conta PARAGOMINAS (IBL) / 14455-0; nenhuma linha de "Extrato de", tabela, "Total", "SAC" ou "Folha" vira lançamento', () => {
    const r = resultadoDasLinhasPdf(linhas);
    expect(r).toMatchObject({ contaNumero: '14455-0', conta: 'PARAGOMINAS (IBL) / 14455-0' });
    expect(r.rows).toHaveLength(3);
    for (const row of r.rows) expect(row.LANCAMENTO).not.toMatch(/Extrato de|Lançamento|Crédito|Débito|Saldo|Total|SAC|Folha|Futuros/i);
  });

  it('a continuação também pode vir depois do valor: linha sem data e sem valor no topo da página seguinte entra na operação anterior', () => {
    const rows = linhasPdfParaRows([
      cabecalhoTabela(1),
      ln(1, 760, item(X.data, '10/11/2026'), item(X.hist, 'PIX QR CODE DINAMIC'), item(X.dcto + 2, '1142129'), item(X.credito + 20, '99,90'), item(X.saldo + 5, '292.657,49')),
      ln(2, 790, item(X.hist, 'REM: Cliente Teste de Mat 10/11')),
      ln(2, 770, item(X.hist, 'TARIFA BANCARIA'), item(X.dcto + 2, '9'), item(X.debito + 20, '1,80'), item(X.saldo + 5, '292.655,69')),
    ]);
    expect(rows.map(r => r.LANCAMENTO)).toEqual(['PIX QR CODE DINAMIC REM: Cliente Teste de Mat 10/11', 'TARIFA BANCARIA']);
  });

  it('controle: operação completa no fim da página 1 e outra no topo da página 2 continuam separadas', () => {
    const rows = linhasPdfParaRows([
      cabecalhoTabela(1),
      ln(1, 64, item(X.data, '10/11/2026'), item(X.hist, 'PIX QR CODE DINAMIC'), item(X.dcto + 2, '1142129'), item(X.credito + 20, '99,90'), item(X.saldo + 5, '292.657,49')),
      ln(1, 60, item(X.hist, 'REM: Cliente Teste de Mat 10/11')),
      ln(2, 790, item(X.hist, 'PIX QR CODE DINAMIC'), item(X.dcto + 2, '1142200'), item(X.credito + 20, '50,00'), item(X.saldo + 5, '292.707,49')),
      ln(2, 786, item(X.hist, 'REM: Outro Cliente 10/11')),
    ]);
    expect(rows.map(r => [r.LANCAMENTO, r.VALOR, r.DCTO])).toEqual([
      ['PIX QR CODE DINAMIC REM: Cliente Teste de Mat 10/11', '99,90', '1142129'],
      ['PIX QR CODE DINAMIC REM: Outro Cliente 10/11', '50,00', '1142200'],
    ]);
  });

  it('sem número de página (leitura antiga) o agrupamento continua pelo espaçamento vertical', () => {
    const semPagina = linhas.map(({ pagina: _p, ...l }) => l);
    const rows = linhasPdfParaRows(semPagina);
    // sem a página, o pé da página 1 e o topo da 2 ficam longe: o PIX dividido continua separado (comportamento antigo)
    expect(rows.find(r => r.DCTO === '1142129')!.LANCAMENTO).toBe('REM: Cliente Teste de Mat 10/11');
  });
});
