import { describe, it, expect, afterEach } from 'vitest';
import { parseCsvText } from '@/lib/extrato-parser';
import { movimentosDoExtrato } from '@/lib/extrato-importacao';
import { aplicarEscolha, contaDoArquivo, linhasDoResumo, periodoDoArquivo, prepararArquivo, situacaoDoPreparo } from '@/lib/importacao-lote';
import { definirEmpresasLiberadas } from '@/lib/utils';
import type { ContaBancaria, Movimento } from '@/lib/types';

// Extratos sintéticos no layout CSV do Bradesco (o mesmo parser da importação individual). Contas do mapa da importação:
// 26809-7 → "AUGUSTO CORREA / 26809-7", LA, "Filial - Augusto Correa". 99999-9 não está no mapa.
const csv = (conta: string | null, linhas: string[], operacao = '04/11/2026') => parseCsvText([
  conta ? `Extrato de: Agência: 1234 | Conta: ${conta}` : 'Extrato de: CONTA TESTE',
  `Data da operação: ${operacao}`,
  'Data;Lançamento;Dcto.;Crédito (R$);Débito (R$);Saldo (R$)',
  ...linhas,
].join('\n'));
const AUGUSTO: ContaBancaria = { id: 1, nome: 'AUGUSTO CORREA / 26809-7', empresaNome: 'LA', filial: 'Filial - Augusto Correa', saldoInicial: 0, tipo: 'banco', ativa: true };
const OUTRA: ContaBancaria = { id: 2, nome: 'OUTRA CONTA / 11111-1', empresaNome: 'LA', filial: 'Filial - Outra', saldoInicial: 0, tipo: 'banco', ativa: true };
const DE_RA: ContaBancaria = { id: 3, nome: 'CONTA RA / 22222-2', empresaNome: 'RA', filial: 'Filial - RA', saldoInicial: 0, tipo: 'banco', ativa: true };
const L = ['02/11/2026;TARIFA BANCARIA CESTA;55;;10,00;', '03/11/2026;PIX RECEBIDO REM: CLIENTE A;77;100,00;;'];

afterEach(() => definirEmpresasLiberadas(null));

describe('conta do arquivo: mesma regra da importação individual, conferida com o cadastro', () => {
  it('conta do mapa e cadastro igual: pronta, e grava exatamente o que a individual gravaria', () => {
    const r = csv('26809-7', L);
    const c = contaDoArquivo(r, [AUGUSTO, OUTRA]);
    expect(c.situacao).toBe('ok');
    expect(c.destino).toEqual({ conta: 'AUGUSTO CORREA / 26809-7', contaNumero: '26809-7', filial: 'Filial - Augusto Correa', empresa: 'LA' });
    // O que a individual grava: movimentosDoExtrato com os campos lidos do arquivo (etapa Classificar).
    const individual = movimentosDoExtrato(r.rows, { conta: r.conta!, contaNumero: r.contaNumero!, filial: r.filial!, empresa: r.empresa! }).movimentos;
    const lote = prepararArquivo(r.rows, c.destino!, [], r.dataOperacao).movimentos;
    const campos = (m: any) => ({ banco: m.banco, empresaNome: m.empresaNome, filial: m.filial, status: m.status, origem: m.origem, valor: m.valor, dataPagamento: m.dataPagamento, classificacao: m.classificacao, planoContas: m.planoContas, item: m.item, formaPagamento: m.formaPagamento, documentoBanco: m.documentoBanco });
    expect(lote.map(campos)).toEqual(individual.map(campos));
    expect(lote.every(m => m.status === 'pendente' && m.origem === 'extrato')).toBe(true); // vai para validação, nada publicado
    expect(r.agencia).toBe('1234');
  });

  it('cadastro sem a conta: "conferir conta", sem escolha', () => {
    const c = contaDoArquivo(csv('26809-7', L), [OUTRA]);
    expect(c).toMatchObject({ situacao: 'conferir_conta', opcoesManuais: [] });
    expect(c.motivo).toContain('não está no cadastro');
  });

  it('empresa ou filial do cadastro diferente do mapa, ou cadastro sem filial: "conferir conta"; a confirmação grava empresa e filial do CADASTRO', () => {
    for (const cad of [{ ...AUGUSTO, empresaNome: 'M2' }, { ...AUGUSTO, filial: 'Filial - Bragança' }, { ...AUGUSTO, filial: '' }]) {
      const c = contaDoArquivo(csv('26809-7', L), [cad]);
      expect(c.situacao).toBe('conferir_conta');
      expect(c.opcoesManuais.map(o => o.id)).toEqual([1]);
      expect(aplicarEscolha(c, cad)).toEqual({ conta: 'AUGUSTO CORREA / 26809-7', contaNumero: '26809-7', filial: cad.filial, empresa: cad.empresaNome });
      expect(aplicarEscolha(c, OUTRA)).toBeUndefined(); // outra conta não é aceita
    }
  });

  it('conta fora do mapa: "conferir conta" sem escolha (a individual gravaria "Conta N" / "Filial - Geral")', () => {
    const c = contaDoArquivo(csv('99999-9', L), [{ ...OUTRA, nome: 'X / 99999-9' }]);
    expect(c).toMatchObject({ situacao: 'conferir_conta', opcoesManuais: [] });
  });

  it('sem conta no arquivo: escolha manual só entre as contas permitidas; grava a conta escolhida', () => {
    definirEmpresasLiberadas(['LA']);
    const c = contaDoArquivo(csv(null, L), [AUGUSTO, OUTRA, DE_RA]);
    expect(c.situacao).toBe('conferir_conta');
    expect(c.opcoesManuais.map(o => o.id).sort()).toEqual([1, 2]);
    expect(aplicarEscolha(c, OUTRA)).toEqual({ conta: 'OUTRA CONTA / 11111-1', contaNumero: '', filial: 'Filial - Outra', empresa: 'LA' });
    expect(aplicarEscolha(c, DE_RA)).toBeUndefined();
  });

  it('grupo sem acesso (inclusive liberação vencida, que tira a empresa da lista): "sem permissão"', () => {
    definirEmpresasLiberadas(['RA']);
    expect(contaDoArquivo(csv('26809-7', L), [AUGUSTO]).situacao).toBe('sem_permissao');
    definirEmpresasLiberadas([]);
    expect(contaDoArquivo(csv('26809-7', L), [AUGUSTO]).situacao).toBe('sem_permissao');
  });
});

describe('preparo do arquivo: duplicidade, Dcto. repetido, corte', () => {
  const destino = { conta: 'AUGUSTO CORREA / 26809-7', contaNumero: '26809-7', filial: 'Filial - Augusto Correa', empresa: 'LA' };
  const gravado = (x: Record<string, unknown>): Partial<Movimento> => ({ id: `g${Math.random()}`, banco: destino.conta, origem: 'extrato', status: 'pendente', ...x } as Partial<Movimento>);

  it('já gravado com o mesmo Dcto.: não entra ("já existiam"); o resto entra; situação "com lançamentos já importados"', () => {
    const r = csv('26809-7', L);
    const existentes = [gravado({ item: 'TARIFA BANCARIA CESTA - Tarifas', valor: 10, formaPagamento: 'SAÍDA', dataPagamento: '2026-11-02', documentoBanco: { documento: '55' } })];
    const p = prepararArquivo(r.rows, destino, existentes, r.dataOperacao);
    expect(p.jaExistiam).toBe(1);
    expect(p.envio.map(m => m.valor)).toEqual([100]);
    expect(situacaoDoPreparo(p)).toBe('com_existentes');
  });

  it('entre arquivos do mesmo lote: o mesmo lançamento em dois extratos entra uma vez', () => {
    const a = csv('26809-7', L);
    const b = csv('26809-7', [...L, '03/11/2026;TARIFA BANCARIA DOC;88;;5,00;']);
    const pa = prepararArquivo(a.rows, destino, [], a.dataOperacao);
    const pb = prepararArquivo(b.rows, destino, pa.envio, b.dataOperacao);
    expect(pa.envio).toHaveLength(2);
    expect(pb.jaExistiam).toBe(2);
    expect(pb.envio.map(m => m.valor)).toEqual([5]);
  });

  it('Dcto. repetido (mesmo Dcto., valor, dia e sentido) no arquivo, com par já gravado: "Conferir" (fica de fora e vai para o resumo)', () => {
    const r = csv('26809-7', ['02/11/2026;TARIFA BANCARIA CESTA;55;;10,00;', '02/11/2026;TARIFA BANCARIA CESTA;55;;10,00;']);
    const existentes = [gravado({ item: 'TARIFA BANCARIA CESTA - Tarifas', valor: 10, formaPagamento: 'SAÍDA', dataPagamento: '2026-11-02', documentoBanco: { documento: '55' } })];
    const p = prepararArquivo(r.rows, destino, existentes, r.dataOperacao);
    // Mesma chave (conta, dia, valor, histórico) de uma linha de outro lote: a que casou vira "Possível duplicidade"
    // (n-ésima ocorrência: 1 gravada, 2 no arquivo → 1 duplicidade e 1 nova); fica de fora e vai para o resumo.
    expect(p.conferir).toHaveLength(0);
    expect(p.duplicidade).toHaveLength(1);
    expect(p.envio).toHaveLength(1);
    expect(linhasDoResumo(p.duplicidade)).toEqual([{ data: '2026-11-02', descricao: expect.stringContaining('TARIFA BANCARIA CESTA'), valor: 10 }]);
  });

  it('mesmo Dcto. com valor diferente não é repetido: o já gravado é reconhecido e o outro entra', () => {
    const r = csv('26809-7', ['02/11/2026;LIQUIDACAO DE COBRANCA;4038827;9.083,73;;', '02/11/2026;LIQUIDACAO DE COBRANCA;4038827;1.520,40;;']);
    const existentes = [gravado({ item: 'LIQUIDACAO DE COBRANCA - x', valor: 9083.73, formaPagamento: 'ENTRADA', dataPagamento: '2026-11-02', documentoBanco: { documento: '4038827' }, status: 'conciliado' })];
    const p = prepararArquivo(r.rows, destino, existentes, r.dataOperacao);
    expect(p.jaExistiam).toBe(1);
    expect(p.conferir).toHaveLength(0);
    expect(p.envio.map(m => m.valor)).toEqual([1520.4]);
  });

  it('depois da data de corte (dia anterior à data da operação): fica de fora e vai para o resumo', () => {
    const r = csv('26809-7', [...L, '04/11/2026;TARIFA BANCARIA NOVA;99;;3,00;'], '04/11/2026');
    const p = prepararArquivo(r.rows, destino, [], r.dataOperacao);
    expect(p.corte).toBe('2026-11-03');
    expect(linhasDoResumo(p.aposCorte)).toEqual([{ data: '2026-11-04', descricao: expect.stringContaining('TARIFA BANCARIA NOVA'), valor: 3 }]);
    expect(p.envio).toHaveLength(2);
    expect(periodoDoArquivo(p.movimentos)).toEqual({ de: '2026-11-02', ate: '2026-11-04' });
  });
});

describe('agência lida do cabeçalho (só para conferência)', () => {
  it('"Agência: 1234", "CC: 0123 14455-0" e "Agência | Conta" seguido de "01234 | 0026809-7"', async () => {
    const { agenciaDoTexto } = await import('@/lib/extrato-parser');
    expect(agenciaDoTexto('Extrato de: Agência: 1234 | Conta: 26809-7')).toBe('1234');
    expect(agenciaDoTexto('CC: 0123 14455-0')).toBe('123');
    expect(agenciaDoTexto('AGENCIA | CONTA\n01234 | 0026809-7')).toBe('1234');
    expect(agenciaDoTexto('sem agência aqui')).toBeUndefined();
  });
});
