import { describe, it, expect } from 'vitest';
import { classificarMovimento } from '@/lib/classificador';

// Transferência "TRANSF CC PARA CC" com empresa do grupo: REPASSES ( C ) na entrada e REPASSES ( D ) na saída, com a
// razão social completa ou truncada pelo banco (inclusive as razões novas).
const C = 'REPASSES ( C )';
const D = 'REPASSES ( D )';
const conta = '000-0';

describe('classificador: empresa do grupo pela razão social completa ou truncada', () => {
  it('"TRANSF CC PARA CC PJ LA TELECOMUNICACOES LTDA": entrada REPASSES ( C ), saída REPASSES ( D )', () => {
    const h = 'TRANSF CC PARA CC PJ LA TELECOMUNICACOES LTDA';
    expect(classificarMovimento(h, 'ENTRADA', conta).classificacao).toBe(C);
    expect(classificarMovimento(h, 'SAÍDA', conta).classificacao).toBe(D);
  });

  it('razão truncada pelo banco ("LA TELECOMUNICACOES L") também é do grupo', () => {
    const h = 'TRANSF CC PARA CC PJ LA TELECOMUNICACOES L';
    expect(classificarMovimento(h, 'ENTRADA', conta).classificacao).toBe(C);
    expect(classificarMovimento(h, 'SAÍDA', conta).classificacao).toBe(D);
  });

  it('IBL BANDA LARGA (completa e truncada) e M L NET SERVICOS (truncada "M L NET SERV")', () => {
    expect(classificarMovimento('TRANSF CC PARA CC IBL BANDA LARGA LTDA', 'ENTRADA', conta).classificacao).toBe(C);
    expect(classificarMovimento('TRANSF CC PARA CC IBL BANDA L', 'SAÍDA', conta).classificacao).toBe(D);
    expect(classificarMovimento('TRANSF CC PARA CC PJ M L NET SERV', 'SAÍDA', conta).classificacao).toBe(D);
  });

  it('RA TELECOMUNICACOES continua reconhecida (regra antiga, sem regressão)', () => {
    expect(classificarMovimento('TRANSF CC PARA CC PJ RA TELECOMUNICACOES LTDA', 'ENTRADA', conta).classificacao).toBe(C);
  });

  it('nome sem relação com o grupo não vira repasse por esta regra', () => {
    expect(classificarMovimento('TRANSF CC PARA CC PJ MERCADO XYZ LTDA', 'SAÍDA', conta).classificacao).not.toBe(D);
  });
});
