import { describe, it, expect } from 'vitest';
import { classificarMovimento } from '@/lib/classificador';

// Entrada "TED-TRANSF ELET DISPON": cartão primeiro; empresa do grupo = REPASSES ( C ); cliente = RECEITAS / Pix.
// Depósitos (DEP DINHEIRO, DEP CORBAN, DEPOSITO) continuam em Depósitos.
const conta = '000-0';
const entrada = (h: string) => classificarMovimento(h, 'ENTRADA', conta);

describe('classificador: TED de cliente é Pix (entrada)', () => {
  it('TED de cliente (fora do grupo) → RECEITAS / Pix', () => {
    expect(entrada('TED-TRANSF ELET DISPON REMET.DB3 SERVICOS DE TELE')).toEqual({ classificacao: 'RECEITAS', planoContas: 'Pix', centroCusto: '' });
  });

  it('TED de empresa do grupo (razão completa no histórico) → REPASSES ( C )', () => {
    expect(entrada('TED-TRANSF ELET DISPON REMET.FIBRA X TELECOM LTDA').classificacao).toBe('REPASSES ( C )');
  });

  it('TED de empresa do grupo com razão truncada pelo banco → REPASSES ( C )', () => {
    expect(entrada('TED-TRANSF ELET DISPON REMET.LA TELECOMUNICACOES L').classificacao).toBe('REPASSES ( C )');
  });

  it('TED com bandeira/adquirente (CIELO) → Cartão', () => {
    expect(entrada('TED-TRANSF ELET DISPON REMET.CIELO SA')).toEqual({ classificacao: 'RECEITAS', planoContas: 'Cartão', centroCusto: '' });
  });

  it('depósitos continuam em Depósitos', () => {
    expect(entrada('DEP DINHEIRO ATM 0123').planoContas).toBe('Depósitos');
    expect(entrada('DEP CORBAN 99999').planoContas).toBe('Depósitos');
    expect(entrada('DEPOSITO EM CONTA').planoContas).toBe('Depósitos');
  });
});
