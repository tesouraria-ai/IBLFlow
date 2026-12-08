import { describe, it, expect } from 'vitest';
import { acharAbaPorNome, analisarSincronismo, avisoDeSeguranca, avisoLeituraSuspeita, ehSangria, linhasDaAbaParaObjetos, motivoIgnorado, motivoPendencia, receitasDaAba, triarReceitasSisgp } from '@/lib/receitas-sisgp-sync';
import type { LinhaReceitaCaixa } from '@/lib/sisgp-receitas';

const CAB = ['data', 'Grupo', 'filialMovimento', 'sangria', 'historico', 'natureza', 'valor', 'status', 'conta', 'tipoMovimento', 'observacoes', 'Forma de Pagamento', 'id', 'extra ignorada'];
/** Linha como a aba traz (texto formatado do Sheets). */
const linha = (p: Record<string, string>) => [
  p.data ?? '16/11/2026', p.Grupo ?? 'RA', p.filialMovimento ?? 'Açailândia', p.sangria ?? 'FALSE', p.historico ?? 'VENDA BALCÃO', '', p.valor ?? '80,00',
  p.status ?? 'N', 'CAIXA', p.tipoMovimento ?? 'C', '', p.forma ?? 'Dinheiro Sistema', p.id ?? '1001', 'lixo',
];
const aba = (...linhas: string[][]) => [CAB, ...linhas];
const L = (p: Record<string, string>): LinhaReceitaCaixa => receitasDaAba(aba(linha(p))).linhas[0]!;

describe('aba e leitura', () => {
  it('acha a aba pelo nome sem diferença de maiúsculas, acentos ou espaços', () => {
    expect(acharAbaPorNome(['ANALITICO', 'RECEITAS  SISGP', 'Em aberto'], 'Receitas Sisgp')).toBe('RECEITAS  SISGP');
    expect(acharAbaPorNome(['receitas sisgp'])).toBe('receitas sisgp');
    expect(acharAbaPorNome(['Receitas Analitico'])).toBeNull();
  });
  it('linhas em branco somem; colunas extras são ignoradas; valor com vírgula e data dd/mm/aaaa', () => {
    const { linhas, lidas } = receitasDaAba(aba(linha({ valor: '1.234,56' }), ['', '', '', '']));
    expect(lidas).toBe(1);
    expect(linhas[0]).toMatchObject({ valor: 1234.56, data: '2026-11-16', id: '1001' });
    expect(linhasDaAbaParaObjetos([])).toEqual([]);
  });
});

describe('sangria', () => {
  it('pela coluna (TRUE/SIM) ou pelo texto (Sangria do operador / FECHAMENTO DE CAIXA)', () => {
    expect(ehSangria(L({ sangria: 'TRUE' }))).toBe(true);
    expect(ehSangria(L({ sangria: 'FALSE' }))).toBe(false);
    expect(ehSangria(L({ historico: 'Sangria do operador' }))).toBe(true);
    expect(ehSangria(L({ historico: 'FECHAMENTO DE CAIXA 16/11' }))).toBe(true);
    expect(ehSangria(L({ historico: 'VENDA BALCÃO' }))).toBe(false);
  });
});

describe('o que é importado, o que é só contado e o que é pendência', () => {
  it('importa só Dinheiro/Depósito, tipo C, sem sangria, sem X/E e de empresa do cadastro', () => {
    expect(motivoIgnorado(L({ forma: 'Dinheiro Sistema' }))).toBeUndefined();
    expect(motivoIgnorado(L({ forma: 'Deposito Sistema', Grupo: 'VE', filialMovimento: 'Dom Eliseu' }))).toBeUndefined();
  });
  it('outras formas, IXC, débitos, X/E e sangria são só contados (cada um com seu motivo)', () => {
    expect(motivoIgnorado(L({ forma: 'PIX' }))).toBe('outra_forma');
    expect(motivoIgnorado(L({ Grupo: 'IBL NET' }))).toBe('grupo_ixc');
    expect(motivoIgnorado(L({ Grupo: 'ER DE ABREU' }))).toBe('grupo_ixc');
    expect(motivoIgnorado(L({ tipoMovimento: 'D' }))).toBe('tipo_nao_credito');
    expect(motivoIgnorado(L({ status: 'X' }))).toBe('cancelado_estorno');
    expect(motivoIgnorado(L({ status: 'E' }))).toBe('cancelado_estorno');
    expect(motivoIgnorado(L({ sangria: 'TRUE' }))).toBe('sangria');
  });
  it('pendências (não gravar): empresa não reconhecida, valor zero, data fora do mês', () => {
    expect(motivoPendencia(L({ Grupo: 'FOO' }), '2026-11')).toBe('empresa_nao_reconhecida');
    // OLIVEIRA fora de Castanhal segue para a comparação com o caixa (vira RA); sem casamento, o planejador a põe como pendência.
    expect(motivoPendencia(L({ Grupo: 'OLIVEIRA', filialMovimento: 'Açailândia' }), '2026-11')).toBeUndefined();
    expect(motivoPendencia(L({ valor: '0,00' }), '2026-11')).toBe('valor_zero');
    expect(motivoPendencia(L({ data: '03/12/2026' }), '2026-11')).toBe('data_fora_do_mes');
    expect(motivoPendencia(L({ Grupo: 'OLIVEIRA', filialMovimento: 'Castanhal' }), '2026-11')).toBeUndefined(); // vira RA
  });
  it('triagem fecha: cada linha cai em exatamente um destino', () => {
    const linhas = receitasDaAba(aba(
      linha({ id: '1' }), linha({ id: '2', forma: 'PIX' }), linha({ id: '3', Grupo: 'FOO' }), linha({ id: '4', status: 'X' }), linha({ id: '5', valor: '0' }),
    )).linhas;
    const t = triarReceitasSisgp(linhas, '2026-11');
    expect(t.aceitas.map(l => l.id)).toEqual(['1']);
    expect(t.ignoradas).toMatchObject({ outra_forma: 1, cancelado_estorno: 1 });
    expect(t.pendencias.map(p => p.tipo)).toEqual(['empresa_nao_reconhecida', 'valor_zero']);
  });
});

describe('sincronismo: nada é removido, só listado', () => {
  it('receita SISGP que sumiu da aba: pendência "sumiu da aba"; X/E não vira pendência aqui (é cancelada); sem mudança: nada', () => {
    const sisgp = [{ id: 'sisgp-rec-1' }, { id: 'sisgp-rec-2' }, { id: 'sisgp-rec-3' }];
    const motivo = new Map<string, string | null>([['2', 'cancelado_estorno'], ['3', null]]);
    const a = analisarSincronismo(sisgp, motivo);
    expect(a.pendencias.map(p => [p.id, p.tipo])).toEqual([['sisgp-rec-1', 'sumiu_da_aba']]);
    expect(a.sumiram).toBe(1);
    expect(a.mudaram).toBe(0);
  });
  it('mudança para outro motivo de ignorar (sangria) vira "mudou na aba" com o motivo', () => {
    const a = analisarSincronismo([{ id: 'sisgp-rec-9' }], new Map([['9', 'sangria']]));
    expect(a.pendencias[0]).toMatchObject({ tipo: 'mudou_na_aba', detalhe: 'sangria' });
  });
});

describe('aviso de segurança', () => {
  it('aba vazia: não processa', () => {
    expect(avisoDeSeguranca(0, 0)).toMatch(/vazia/);
  });
  it('aba com menos de 50% das receitas já importadas do mês: não processa', () => {
    expect(avisoDeSeguranca(40, 100)).toMatch(/menos de 50%/);
    expect(avisoDeSeguranca(50, 100)).toBeNull();
    expect(avisoDeSeguranca(10, 0)).toBeNull(); // mês sem nada importado ainda
  });
});

describe('pendência que continua na aba não é "sumiu" e não conta como sumida', () => {
  it('receita importada que hoje tem data fora do mês continua na aba: "mudou na aba", sumiram = 0', () => {
    const a = analisarSincronismo([{ id: 'sisgp-rec-7' }], new Map([['7', 'data_fora_do_mes']]));
    expect(a.sumiram).toBe(0);
    expect(a.mudaram).toBe(1);
    expect(a.pendencias[0]).toMatchObject({ tipo: 'mudou_na_aba', detalhe: 'data_fora_do_mes' });
  });
  it('data ilegível é motivo próprio (data_invalida), não "fora do mês"', () => {
    expect(motivoPendencia(L({ data: '' }), '2026-11')).toBe('data_invalida');
    expect(motivoPendencia(L({ data: '15/10/2026' }), '2026-11')).toBe('data_fora_do_mes');
  });
  it('linhasDaAbaParaObjetos mantém número como número (data de série e valor)', () => {
    const [o] = linhasDaAbaParaObjetos([['data', 'valor'], [46331, 80]]);
    expect(o).toEqual({ data: 46331, valor: 80 });
  });
  it('trava de leitura suspeita: limites de 20%', () => {
    expect(avisoLeituraSuspeita({ sumiram: 2, sisgpNoMes: 10, dinheiroDeposito: 0, datasForaOuInvalidas: 0 })).toBeNull();
    expect(avisoLeituraSuspeita({ sumiram: 3, sisgpNoMes: 10, dinheiroDeposito: 0, datasForaOuInvalidas: 0 })).toMatch(/^leitura suspeita – conferir formato da aba/);
    expect(avisoLeituraSuspeita({ sumiram: 0, sisgpNoMes: 0, dinheiroDeposito: 10, datasForaOuInvalidas: 3 })).toMatch(/leitura suspeita/);
    expect(avisoLeituraSuspeita({ sumiram: 0, sisgpNoMes: 0, dinheiroDeposito: 10, datasForaOuInvalidas: 2 })).toBeNull();
  });
});
