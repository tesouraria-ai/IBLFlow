import { describe, it, expect, beforeEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { CAMPOS, converterPlanilha, criarCasadorDeBancos, empresaDoCadastro, filialDoCadastro } from '@/lib/importacao-planilha';
import { chaveEmpresa, chaveFilial, filiaisDaEmpresa, valorDoCadastro } from '@/lib/opcoes-edicao';
import { SelectCadastro } from '@/components/edicao-lancamento';
import type { ContaBancaria } from '@/lib/types';

// Cadastro sintético: contas com a filial do cadastro (nome oficial, com acento) e empresas cadastradas.
const bancos: ContaBancaria[] = [
  { id: 1, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia', saldoInicial: 0 },
  { id: 2, nome: 'CASTANHAL / 32334-9', empresaNome: 'OLIVEIRA', filial: 'Filial - Castanhal', saldoInicial: 0 },
];
const EMPRESAS = ['RA', 'OLIVEIRA'];

function converter(filial: string, empresaColuna = 'RA', banco = 'AÇAILÂNDIA / 21754-9') {
  const cabecalhos = [...Object.values(CAMPOS), 'Grupo'];
  const valores = ['10/11/2026', 'OUTRAS DESPESAS OPERACIONAIS', 'Energia', 'CONTA DE ENERGIA', 'Boleto', banco, '11/2026', filial, '100,00', '', empresaColuna];
  return converterPlanilha([{ nome: 'aba', cabecalhos, linhas: [{ ...Object.fromEntries(cabecalhos.map((c, i) => [c, valores[i]])), __LINHA: 2 }] }], {
    lote: 'TESTE-FILIAL', empresas: EMPRESAS, casarBanco: criarCasadorDeBancos(bancos),
  }).convertidas[0]!;
}

beforeEach(() => cleanup());

describe('Importação de Contas a Pagar · empresa e filial sem diferença de escrita', () => {
  it('empresa: "RA", "Ra" e " ra " casam com a empresa cadastrada e gravam o nome do cadastro', () => {
    for (const e of ['RA', 'Ra', ' ra ']) expect(empresaDoCadastro(e, EMPRESAS)).toBe('RA');
    expect(empresaDoCadastro('Oliveira', EMPRESAS)).toBe('OLIVEIRA');
    expect(converter('Filial - Açailândia', 'Ra').movimento.empresaNome).toBe('RA');
    expect(converter('Castanhal', 'oliveira', 'CASTANHAL / 32334-9').movimento.empresaNome).toBe('OLIVEIRA');
  });

  it('filial: AÇAILÂNDIA, Açailândia, Acailandia e com espaços extras casam com "Filial - Açailândia"', () => {
    for (const f of ['AÇAILÂNDIA', 'Açailândia', 'Acailandia', '  AÇAILÂNDIA  ', 'Filial -  açailandia']) {
      expect([f, filialDoCadastro(f, 'RA', bancos)]).toEqual([f, 'Filial - Açailândia']);
    }
  });

  it('filial: MARABÁ, Marabá e MARABA casam com "Filial - Marabá"; SANTA INÊS com "Filial - Santa Inês"; CAXIAS e CASTANHAL também', () => {
    for (const f of ['MARABÁ', 'Marabá', 'MARABA']) expect(filialDoCadastro(f, 'RA', bancos)).toBe('Filial - Marabá');
    expect(filialDoCadastro('SANTA INÊS', 'RA', bancos)).toBe('Filial - Santa Inês');
    expect(filialDoCadastro('santa ines', 'RA', bancos)).toBe('Filial - Santa Inês');
    expect(filialDoCadastro('CAXIAS', 'RA', bancos)).toBe('Filial - Caxias');
    expect(filialDoCadastro('CASTANHAL', 'OLIVEIRA', bancos)).toBe('Filial - Castanhal');
  });

  it('filial que não existe no cadastro continua como veio (fica "fora do cadastro" na edição)', () => {
    expect(filialDoCadastro('CIDADE INEXISTENTE', 'RA', bancos)).toBe('CIDADE INEXISTENTE');
    expect(filialDoCadastro('', 'RA', bancos)).toBe('');
  });

  it('o lançamento gravado usa o nome do cadastro (empresa e filial); banco e conta como antes', () => {
    const l = converter('AÇAILÂNDIA', 'ra');
    expect(l.movimento).toMatchObject({ empresaNome: 'RA', filial: 'Filial - Açailândia', banco: 'AÇAILÂNDIA / 21754-9' });
    expect(l.pendencias).toEqual([]);
    // Filial fora do cadastro: nunca grava o texto da planilha; a linha espera a escolha.
    const fora = converter('CIDADE INEXISTENTE');
    expect(fora.movimento.filial).toBe('');
    expect(fora.pendencias).toContain('filial');
    expect(fora.motivoPendencia).toBe('Empresa/filial não cadastrada: filial "CIDADE INEXISTENTE" em RA');
  });

  it('edição: valor gravado com outra escrita mostra a opção do cadastro, sem "(fora do cadastro)"', () => {
    const filiais = filiaisDaEmpresa(bancos, 'RA').map(f => ({ value: f, label: f }));
    expect(valorDoCadastro(filiais, 'AÇAILÂNDIA', chaveFilial)).toBe('Filial - Açailândia');
    expect(valorDoCadastro(filiais, 'CIDADE INEXISTENTE', chaveFilial)).toBe('CIDADE INEXISTENTE');
    // sem chave (outros campos): texto exato, como antes
    expect(valorDoCadastro(filiais, 'AÇAILÂNDIA')).toBe('AÇAILÂNDIA');

    render(<SelectCadastro rotulo="Filial" chave={chaveFilial} value="MARABÁ" opcoes={filiais} onChange={() => {}} />);
    const sel = screen.getByLabelText('Filial') as HTMLSelectElement;
    expect(sel.value).toBe('Filial - Marabá');
    expect(sel.textContent).not.toContain('fora do cadastro');
    cleanup();

    const empresas = [{ value: 'RA TELECOM', label: 'RA TELECOM' }, { value: 'OLIVEIRA', label: 'OLIVEIRA' }];
    render(<SelectCadastro rotulo="Empresa" chave={chaveEmpresa} value="Ra" opcoes={empresas} onChange={() => {}} />);
    expect((screen.getByLabelText('Empresa') as HTMLSelectElement).value).toBe('RA TELECOM');
    cleanup();

    render(<SelectCadastro rotulo="Filial" chave={chaveFilial} value="CIDADE INEXISTENTE" opcoes={filiais} onChange={() => {}} />);
    expect(screen.getByRole('option', { name: 'CIDADE INEXISTENTE (fora do cadastro)' })).toBeTruthy();
  });
});
