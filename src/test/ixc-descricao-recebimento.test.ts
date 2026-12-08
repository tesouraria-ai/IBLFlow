import { describe, it, expect } from 'vitest';
import { descricaoRecebimento } from '@/lib/ixc-sincronizacao';

describe('descrição do recebimento: "doc.: N" uma vez só', () => {
  it('histórico SEM "doc.:": acrescenta o documento uma vez', () => {
    expect(descricaoRecebimento('Rec. NOME DO CLIENTE', '4148577')).toBe('Rec. NOME DO CLIENTE doc.: 4148577');
  });

  it('histórico COM "doc.: N" (como vem do IXC): não repete', () => {
    expect(descricaoRecebimento('Rec. NOME DO CLIENTE doc.: 4148577', '4148577')).toBe('Rec. NOME DO CLIENTE doc.: 4148577');
  });

  it('"doc:" sem ponto e com espaços também conta como documento já presente', () => {
    expect(descricaoRecebimento('Rec. NOME doc:4148577', '4148577')).toBe('Rec. NOME doc:4148577');
  });

  it('o prefixo "Rec." do histórico não se repete e é tirado do nome', () => {
    expect(descricaoRecebimento('rec. NOME', '1')).toBe('Rec. NOME doc.: 1');
  });

  it('sem histórico: "Recebimento" com o documento, uma vez', () => {
    expect(descricaoRecebimento('', '99')).toBe('Rec. Recebimento doc.: 99');
  });

  it('sem documento: não acrescenta "doc.:" vazio', () => {
    expect(descricaoRecebimento('Rec. NOME', '')).toBe('Rec. NOME');
  });

  it('aplicada duas vezes ao mesmo histórico, o resultado é igual (sem crescer)', () => {
    const uma = descricaoRecebimento('Rec. NOME', '5');
    expect(descricaoRecebimento(uma.replace(/^Rec\. /, 'Rec. '), '5')).toBe(uma);
  });
});
